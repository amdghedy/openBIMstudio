import { exportConstraints, verifyConstraints } from "../modules/cad-viewer/constraint-store";
import { domT } from "../core/dom-translate";
import { registerDirtyCheck } from "../core/dirty-registry"; registerDirtyCheck(() => tabs.some((t) => t.engine.isDirty()));
import { registerEscapeScope } from "../core/escape-all";
/**
 * Drawing Editor — Standalone 2D DWG/DXF Environment.
 *
 * Provides:
 * - Model Space and Layout / Paper Space views
 * - Full-screen crosshairs with central pickbox
 * - Object Snap support (F3) with colored glyphs and snap tooltips
 * - Grid snap (F9 / SNAP) to the SNAPUNIT spacing, independent of OSNAP
 * - Dynamic Input HUD (F12) with real-time coordinate & polar @dist<ang readouts
 * - Authentic User Coordinate System (UCS) 2D/3D icon with World (WCS) & custom origin markers
 * - Interactive in-canvas ViewCube (Top/Front/Roll) and Navigation Bar (Pan/Zoom Extents/Window)
 * - Multi-line command window with real-time Autocomplete popup, command history & aliases:
 *   L (LINE), PL (PLINE), C (CIRCLE), REC (RECTANG), A (ARC), E (ERASE), DI (DIST), AA (AREA),
 *   ID, LI (LIST), Z (ZOOM [All/Extents/Window/Previous]), P (PAN), LA (LAYER), PR (PROPERTIES),
 *   RE (REGEN), UN (UNITS), UCS, PU (PURGE), U (UNDO), REDO, ORTHO (F8), OSNAP (F3), SNAP (F9), GRID (F7), DYN (F12)
 * - Native 2D drawing tools: Line, Polyline, Circle, Rectangle, Arc drafting with Undo/Redo stack
 * - Professional drawing modification tools: MOVE (M), COPY (CO), ROTATE (RO), MIRROR (MI), SCALE (SC),
 *   OFFSET (O) — base-point flows, live ghost preview, dynamic-input prompts, Undo/Redo support
 * - Full Layer Properties Manager (LA) with On/Off, Freeze, Lock, ACI Colors, and Linetypes
 * - Standard Window (blue solid) vs Crossing (green dashed) selection modes
 * - Modern dark charcoal canvas (#212830) with adaptive major/minor grid & colored axes
 */

import { readCadFile } from "../modules/cad-link/index";
import { makeBlock, instantiateBlock, blockToDocument, blockExtent, validateBlockName, type BlockDef } from "../modules/drawings/cad-blocks";
import { blockLib, persistBlockLib } from "../modules/drawings/block-library-store";
import { importSvg } from "../modules/drawings/svg-import";
import { FIELD_KINDS, evaluateField, type FieldKind } from "../modules/drawings/cad-fields";
import { aciToRgb, rgbToCss } from "../modules/drawings/aci";
import { downloadDxf, writeDxf, layoutsNotSaved, DWG_VERSIONS, DEFAULT_DWG_VERSION, dwgVersionLabel, type DwgVersionCode } from "../modules/drawings/dxf-writer";
import { recordRecentDrawing, recentFormatOf } from "./cad-recent";
import { uiAlert } from "../core/notify";
import { describeFlattenedCounts, exportDxfToDwg, validateDxfForDwgExport } from "../modules/drawings/acad-engine";
import {
  forgetSuppliedImage as forgetStoredImage,
  loadSuppliedImages as loadStoredImages,
  saveSuppliedImage as saveStoredImage,
  imageBaseName,
  suppliedImageBytes,
  MAX_DRAWING_BYTES,
} from "../modules/drawings/image-persistence";
import {
  makeClip,
  clipInstances,
  collectClipDeps,
  missingClipDeps,
  serializeClip,
  parseClip,
  type CadClip,
} from "../modules/cad-viewer/clipboard";
import type { DxfAttDef, DxfBlockDef, DxfDimStyle, DxfDocument, DxfEntity, DxfInsert, DxfPageSetup, DxfPoint, DxfViewport, PlotArea } from "../modules/drawings/dxf-types";
import { escapeHtml } from "../core/html-escape";
import { writeDxfDimTolerance } from "../modules/drawings/dxf-dimstyle-tolerance";
import { writeDxfDimAlternate } from "../modules/drawings/dxf-dimstyle-alternate";
import { safeLoad, MarkupsFileSchema } from "../core/safeLoad";
import { setCadHotkeyOwner } from "../core/cad-hotkey-ownership";
import { resolveDblClick } from "../shell/ribbon-collapse";
import { sanitizeSessionUi, sessionUiSignature, hiddenEntityIndexes, sanitizeHiddenEntities, type SessionUi, type SessionHiddenEntities } from "../modules/cad-viewer/session-state";
import * as M from "../modules/cad-viewer/viewer-math";
import { rewriteImperialInput, directNumberFromInput } from "../modules/cad-viewer/imperial";
import { parseTypedPoint } from "../modules/cad-viewer/typed-point";
import { stepDimStyle, dimStyleArgsStep } from "../modules/cad-viewer/dimstyle-continuation";
import { auditNcsLayers } from "../modules/cad-viewer/ncs-layers";
import {
  cellAt,
  cellTextPoint,
  createTable,
  deleteTableColumn,
  deleteTableRow,
  explodeTable,
  insertTableColumn,
  insertTableRow,
  setCellText,
  tableCorners,
  tablePoint,
  tableTextHeight,
  tableWidth,
} from "../modules/drawings/cad-table";
import * as LayerLock from "../modules/cad-viewer/layer-lock";
import * as GridSnap from "../modules/cad-viewer/grid-snap";
import * as Aids from "../modules/cad-viewer/cad-drafting-aids";
import {
  createCadSnapOverride,
  resolveOverrideKeys as resolveCadOverrideKeys,
  isOverrideFirstKey as isCadOverrideFirstKey,
  CAD_SNAP_OVERRIDE_ENTRIES,
  cadSnapOverrideLabel,
  cadSnapOverrideByName,
  CAD_SNAP_OVERRIDE_NAMES,
  type CadSnapOverrideKind,
} from "../modules/cad-viewer/cad-snap-override";
import { resolvedOf, bindDocumentBlocks, setActiveBlocks, touchBlocks, explodeInsert, findBlock, blocksOf, resolveInsert } from "../modules/drawings/block-refs";
import { setCurrentCadDoc, getCurrentCadDoc } from "../modules/cad-viewer/cad-current-doc";
import { downloadCadLayoutPdf, modelVectorLayout } from "../modules/export/cad-layout-plot";
import * as BE from "../modules/drawings/block-edit";
import { XrefStore, composeXrefs, compareXref, type ComposedXref } from "../modules/drawings/xref-engine";
import * as X from "../modules/cad-viewer/modify-math";
import * as FC from "../modules/cad-viewer/fillet-chamfer";
import { solveRelations, describeBridge, relationArity, validateRelation, type Relation, type RelationKind } from "../modules/cad-viewer/constraint-bridge";
import * as AcadParity from "../modules/cad-viewer/acad-parity"
import {
  centerMarkEntities,
  centerLineBetween,
  purgeEmptyLayers,
  selectIdsByLayer,
  selectIdsByType,
  selectionBounds,
  countByType,
  drawingPropsSummary,
  totalLinearLength,
  solidFillEntity,
  bboxPolyline,
  applyByLayer,
  setTextRotation,
  chpropSelection,
  scaleTextHeight,
  justifyText,
  setEntitiesLayer,
  cloneEntitiesToLayer,
  selectionArea,
  reversePolyline,
  setPolylineClosed,
  midpointMarkers,
  intersectionMarkers,
  moveEntitiesBy,
  scaleEntitiesAbout,
  rotateEntitiesAbout,
  mirrorEntities,
  selectionCentroid,
  alignSelection,
  distributeSelection,
  layersOfSelection,
  hideLayersOfSelection,
  showLayersOfSelection,
  invertLayerVisibility,
  hideLayersByPattern,
  duplicateSelection,
  eraseOutsideBounds,
  getFilletRadiusStore,
  setFilletRadiusStore,
  getChamferDistStore,
  setChamferDistStore,
  getPlineWidthStore,
  setPlineWidthStore,
  explodePolylines,
  removeZeroLength,
  countZeroLength,
  CAD_2D_GAP_COMMANDS,
} from "../modules/cad-viewer/cad-2d-critical-gaps";
import {
  changeTextCase,
  replaceInText,
  numberTexts,
  snapToGrid,
  alignCenters,
  circlesToPolylines,
  verticesToPoints,
  describeUnsavedSkipped,
  type TextCase,
} from "../modules/cad-viewer/cad-2d-extras";
import * as PolyBool from "../modules/cad-viewer/poly-boolean";
import * as AcadAdv from "../modules/cad-viewer/acad-advanced";
import { evalExpr, isCalcExpr } from "../modules/cad-viewer/cad-cal";
import { svgIcon, type IconName } from "./icon-set";
import {
  openAiChatInHost, closeAiChat, isAiChatVisible, isAiChatCadHosted, releaseAiChatToDefaultHost, askAiChat,
} from "./ai-chat";
import { promptLine, confirmDialog, pickFromList, openFormModal, showTableDialog } from "./form-modal";
import { loadCadAliases, resolveCadToken, openCadAliasEditor, openCadCommandList, effectiveAliases, registerCadAliasEditorOpener } from "./command-aliases";
import {
  renderAppearanceEditor, openLinetypeManager, openTextStyleManager, placeText, placeMText, editLayerProperty, openLineweightDialog,
  matchProperties, newObjectProps, lineweightPx, setCurrentColor, setCurrentLineType, setCurrentLineweight, getCurrentDrawingProps,
  getLineweightSettings, setLineweightSettings, type CadStyleApi,
} from "./cad-style-ui";
import { LINEWEIGHTS_MM, formatLineweight, lineweightLabel, nearestLineweight } from "../modules/drawings/cad-styles";
import { readDwgPreview, type DwgPreviewImage } from "../modules/drawings/dwg-preview";
import {
  grayscaleChannel,
  loadPlotStyleFile,
  plotStyleByName,
  plotStyleForAci,
  resolvePlotStyle,
  rgbToChannels,
  type PlotStyleTable,
} from "../modules/drawings/plot-styles";
import { isLandXml, parseLandXmlPoints } from "../modules/drawings/landxml";
import { assertFileAllowed, guardSize, guardXmlText, readHead } from "../core/file-guard";
import { HATCH_PATTERN_NAMES, DEFAULT_HATCH_PATTERN, isKnownHatchPattern, patternDefinition, transformToDrawingSpace, type HatchFamilyDef } from "../modules/drawings/hatch-patterns";
import { collectHatchGeometry, detectLoopAt, detectLoopsAt, islandLoopsFor, isIslandStyle, ISLAND_STYLES, type BoundaryResult, type IslandStyle, type LoopsResult } from "../modules/drawings/hatch-boundary";
import * as P from "./cad-params";
import * as DIM from "../modules/cad-viewer/dimension-system";
import { buildDetailCatalog } from "../modules/cad-viewer/detail-catalog";
import { stepDimVariable } from "../modules/cad-viewer/dimstyle-variables";
import { hatchReportLine, type HatchFacts } from "../modules/cad-viewer/hatch-report";
import * as Ann from "../modules/cad-viewer/cad-annotation";
import * as LayerMgr from "../modules/cad-viewer/cad-layer-manager";
import * as Poly from "../modules/cad-viewer/cad-polyline";
import * as Rect from "../modules/cad-viewer/cad-rect";
import * as Sel11 from "../modules/cad-viewer/cad-selection-a11";
import * as Sel18 from "../modules/cad-viewer/cad-selection-a18";
import * as SpaceAdd from "../modules/cad-viewer/cad-space-add";
import * as BlockEdit9 from "../modules/cad-viewer/cad-block-edit-a9";
import * as Dyn9 from "../modules/cad-viewer/cad-dynblock-a9";
import * as Vp8 from "../modules/cad-viewer/cad-viewport-a8";
import { fmtTime } from "../core/region";
import { strokeFontFor, strokeLinePolylines, strokeLineWidth, CAP_UNITS, type StrokeFont } from "../modules/drawings/stroke-font";

type Tool =
  | "pan"
  | "select"
  | "box"
  | "fence"
  | "lasso"
  | "zoomwin"
  | "zoomcenter"
  | "zoomobject"
  | "zoomdynamic"
  | "dist"
  | "chain"
  | "poly"
  | "area"
  | "angle"
  | "bearing"
  | "offset"
  | "coord"
  | "radius"
  | "id"
  | "dim"
  | "dimlinear"
  | "calibrate"
  | "origin"
  | "stamp"
  | "leader"
  | "cloud"
  | "redline"
  | "note"
  | "text"
  | "match"
  | "line"
  | "mline"
  | "copybase"
  | "pasteblock"
  | "box3d"
  | "cyl3d"
  | "circle"
  | "rect"
  | "arc"
  | "erase"
  | "move"
  | "copy"
  | "paste"
  | "rotate"
  | "mirror"
  | "scale"
  // native-engine drafting tools (full 2D drawing ribbon)
  | "polygon"
  | "spline"
  | "ellipse"
  | "donut"
  | "point"
  | "hatch"
  | "wipeout"
  | "xline"
  | "ray"
  | "trim"
  | "extend"
  | "break"
  | "fillet"
  | "chamfer"
  | "join"
  | "explode"
  | "align"
  | "stretch"
  | "matchlayer"
  | "dimang"
  | "dimarc"
  | "dimdia"
  | "dimord"
  | "arpath"
  | "dimcenter"
  | "dimcont"
  | "dimbase"
  | "mtext"
  | "table"
  | "lengthen"
  | "divide"
  | "measure"
  | "ddedit"
  | "layiso"
  | "layoff"
  | "laylck"
  | "layunlck"
  | "mleader"
  // Parametric constraints (one-shot geometric fixes) + Express Tools
  | "con2p"
  | "confix"
  | "txt2mtxt"
  | "explodetext"
  | "textfit"
  | "arctext"
  | "textmask"
  | "breakline"
  | "laymrg"
  | "laydel"
  | "mview";

type ColorMode = "layer" | "bw" | "invert" | "style";
interface Markup {
  kind: "line" | "note" | "dim" | "cloud" | "stamp" | "leader" | "dimang" | "dimarc" | "dimdia" | "dimrad" | "dimcenter";
  pts: M.Pt[];
  text?: string;
}

interface CadCommandDef {
  name: string;
  aliases: string[];
  description: string;
}

const CAD_COMMANDS: CadCommandDef[] = [
  { name: "LINE", aliases: ["L"], description: "Create straight line segments" },
  { name: "PLINE", aliases: ["PL", "POLYLINE"], description: "Create a 2D polyline — in-tool options A (arc) · C (close) · U (undo) · W (width)" },
  { name: "PLINEWID", aliases: [], description: "Default width for newly drawn polylines (PLINEWID <width>)" },
  { name: "CIRCLE", aliases: ["C"], description: "Create a circle from center and radius" },
  { name: "RECTANG", aliases: ["REC", "RECTANGLE"], description: "Create a rectangular polyline" },
  { name: "ARC", aliases: ["A"], description: "Create an arc: 3 points, or Center / End / Angle / Radius / Length options" },
  { name: "ERASE", aliases: ["E", "DEL", "DELETE"], description: "Erase selected objects" },
  { name: "MOVE", aliases: ["M"], description: "Move selected objects a distance and direction" },
  { name: "COPY", aliases: ["CO"], description: "Copy selected objects to multiple placements from one fixed base point" },
  { name: "REVCLOUD", aliases: ["RC", "CLOUD"], description: "Create a revision cloud polyline; click boundary points, then Enter or double-click" },
  { name: "ROTATE", aliases: ["RO"], description: "Rotate selected objects around a base point" },
  { name: "MIRROR", aliases: ["MI"], description: "Mirror selected objects about a two-point axis" },
  { name: "SCALE", aliases: ["SC"], description: "Scale selected objects about a base point" },
  { name: "OFFSET", aliases: ["O"], description: "Create concentric parallel copies at a distance" },
  { name: "DIST", aliases: ["DI", "DISTANCE"], description: "Measure distance and angle between points" },
  { name: "AREA", aliases: ["AA"], description: "Calculate area and perimeter of an object or region" },
  { name: "ID", aliases: ["ID"], description: "Display the coordinate values of a location" },
  { name: "LIST", aliases: ["LI"], description: "Display property data for selected objects" },
  { name: "ZOOM", aliases: ["Z"], description: "Zoom view: [All/Extents/Window/Previous]" },
  { name: "PAN", aliases: ["P"], description: "Move the view without changing magnification" },
  { name: "LAYER", aliases: ["LA", "LAYERS"], description: "Open Layer Properties Manager" },
  { name: "NCSCHECK", aliases: ["NCS"], description: "Check layer names against the US National CAD Standard format (report only)" },
  { name: "LINETYPE", aliases: ["LT", "LTYPE"], description: "Open the Linetype Manager (load linetypes, set current)" },
  { name: "LTSCALE", aliases: ["LTS"], description: "Set the global linetype scale, e.g. LTSCALE 2" },
  { name: "CANNOSCALE", aliases: ["ANNOSCALE"], description: "Set the annotation scale, e.g. CANNOSCALE 1:50 — text, leaders and dimension arrowheads render at this scale" },
  { name: "STYLE", aliases: ["ST"], description: "Open the Text Style Manager (fonts, heights, presets)" },
  { name: "TEXT", aliases: ["T", "DT", "DTEXT"], description: "Place text with the current text style" },
  { name: "MTEXT", aliases: ["MT"], description: "Place multiline text with a column width (wraps at the width)" },
  { name: "MATCHPROP", aliases: ["MA"], description: "Copy layer, colour, linetype and lineweight from one object to others" },
  { name: "PROPERTIES", aliases: ["PR", "CH", "PROP"], description: "Show properties inspector" },
  { name: "REGEN", aliases: ["RE", "REA", "REGENALL"], description: "Regenerate view and graphics" },
  { name: "UNITS", aliases: ["UN"], description: "Control coordinate and angle display format" },
  { name: "UCS", aliases: ["UCS"], description: "Manage User Coordinate System" },
  { name: "PURGE", aliases: ["PU"], description: "Remove unused named items and empty layers" },
  { name: "AUDIT", aliases: ["AUDIT"], description: "Audit drawing database integrity" },
  { name: "ORTHO", aliases: ["ORTHOMODE", "F8"], description: "Constrain cursor movement horizontally/vertically" },
  { name: "NEW", aliases: [], description: "Start a new blank drawing (the current one is abandoned — save first)" },
  { name: "GROUP", aliases: [], description: "Create a named group from the selection (GROUP <name>), list groups (GROUP), or recall a group's selection (GROUP <existing>)" },
  { name: "PICKSTYLE", aliases: [], description: "Group selection: PICKSTYLE 1 (default) makes a pick on any member select the whole group, PICKSTYLE 0 selects single objects" },
  { name: "LIMITS", aliases: [], description: "Set/report the drawing limits rectangle (LIMITS 0,0 420,297)" },
  { name: "QDIM", aliases: [], description: "Quick dimension: aligned dimensions on every selected LINE" },
  { name: "UCSVIEW", aliases: ["UCSV"], description: "Toggle UCS display — ON applies the drawing's saved view rotation (like AutoCAD), OFF shows raw world coordinates" },
  { name: "NAMEDVIEWS", aliases: ["VIEWFILE"], description: "List the named views stored in the drawing file (its VIEW table)" },
  { name: "IMAGEATTACH", aliases: ["IATTACH"], description: "Supply a raster image file the drawing references (the pixels are never inside the DWG or DXF)" },
  { name: "IMAGELIST", aliases: ["IMGLS"], description: "List the raster images the drawing references and whether each one has been supplied" },
  { name: "IMAGEFOLDER", aliases: ["IMGDIR"], description: "Supply a folder of raster files at once — a drawing that arrives with its images beside it resolves them all" },
  { name: "DUCS", aliases: ["F6"], description: "Toggle Dynamic UCS (F6) — the UCS follows the plane of the entity under the cursor; in this 2D viewer the switch is live and persisted, the 3D face alignment has no 3D surface to act on" },
  { name: "DIMSPACE", aliases: [], description: "Even spacing between selected linear/aligned dimensions (DIMSPACE <gap> or DIMSPACE AUTO)" },
  { name: "DIMBREAK", aliases: [], description: "Break dimension lines where selected geometry crosses them" },
  { name: "DIMOVERRIDE", aliases: ["DOV"], description: "Per-dimension style overrides — TEXTHEIGHT, ARROWSIZE, PRECISION, COLOR, SCALE, SUFFIX; CLEAR resets" },
  { name: "DIMDISASSOCIATE", aliases: [], description: "Detach selected dimensions from their geometry" },
  { name: "HYPERLINK", aliases: [], description: "Attach a URL to selected objects (HYPERLINK <url>), list them, or clear (HYPERLINK REMOVE)" },
  { name: "POLAR", aliases: ["F10"], description: "Toggle angular tracking from the last picked point" },
  { name: "POLARANG", aliases: ["PANG"], description: "Set the polar tracking angle increment in degrees" },
  { name: "OSNAP", aliases: ["F3"], description: "Toggle Object Snaps" },
  { name: "OSNAPSET", aliases: ["OSMODE"], description: "Choose which object snap modes are active" },
  { name: "QMEASURE", aliases: ["QM"], description: "Show live geometric measurements while hovering over objects" },
  { name: "GRID", aliases: ["F7"], description: "Toggle coordinate grid display" },
  { name: "DYN", aliases: ["DYNMODE", "F12"], description: "Toggle Dynamic Input HUD at cursor" },
  { name: "SNAP", aliases: ["F9", "SNAPMODE"], description: "Toggle grid snapping" },
  { name: "UNDO", aliases: ["U"], description: "Undo the last drafting or modify operation" },
  { name: "REDO", aliases: ["REDO"], description: "Redo the previously undone operation" },
  { name: "PLOT", aliases: ["PRINT"], description: "Plot drawing to PDF or physical paper" },
  { name: "MVIEW", aliases: ["MV"], description: "Create a viewport on the current paper layout — pick two corners, then a scale" },
  { name: "VPORT", aliases: ["VP"], description: "Edit the current layout's viewports — scale, lock and clip" },
  { name: "PAGESETUP", aliases: ["PAGE"], description: "Named page setups (paper, orientation, plot scale, plot area) for layouts" },
  { name: "QSAVE", aliases: ["SAVE"], description: "Save the edited drawing as a DXF file" },
  { name: "SAVEAS", aliases: ["SA"], description: "Choose DXF or DWG for export" },
  { name: "DWGSAVE", aliases: ["EXPORTDWG"], description: "Export the edited drawing as a native DWG file (in the version set by DWGVERSION)" },
  { name: "DWGVERSION", aliases: ["DWGVER"], description: "Choose the target DWG version for export (2000 to 2018)" },
  { name: "DATAEXTRACT", aliases: ["EATTEXT", "DX"], description: "Export all entity data (layer, type, colour, geometry) to a CSV file" },
  { name: "LANDXMLIN", aliases: ["XMLIN"], description: "Import survey points from a LandXML CgPoints file" },
  { name: "SVGSAVE", aliases: ["EXPORTSVG"], description: "Export the current view as an SVG image" },
  { name: "COPYCLIP", aliases: ["CC"], description: "Super Copy: copy selected objects with their layers, linetypes and text styles to the cross-drawing clipboard (Ctrl+C / Ctrl+Shift+C)" },
  { name: "PASTECLIP", aliases: [], description: "Paste clipboard objects into this drawing — click to place, repeat for multiple copies (Ctrl+V / Ctrl+Shift+V)" },
  { name: "PASTEORIG", aliases: [], description: "Paste clipboard at the original coordinates (Ctrl+Alt+V)" },
  { name: "SAVEALL", aliases: ["SALL"], description: "Save every open drawing tab" },
  { name: "CLOSE", aliases: [], description: "Close the current drawing tab" },
  { name: "CLEANSCREEN", aliases: ["CLEAN"], description: "Toggle clean screen mode (Ctrl+0)" },
  // ── Native-engine drafting commands (full 2D drawing ribbon) ──
  { name: "XLINE", aliases: ["XL"], description: "Create an infinite construction line" },
  { name: "RAY", aliases: ["RAY"], description: "Create a one-sided ray from a point" },
  { name: "POLYGON", aliases: ["POL"], description: "Create a regular polygon (3-1024 sides)" },
  { name: "SPLINE", aliases: ["SPL"], description: "Create a smooth spline through picked points" },
  { name: "ELLIPSE", aliases: ["EL"], description: "Create an ellipse from center and two axes" },
  { name: "DONUT", aliases: ["DO"], description: "Create a filled ring (donut) from center and radius" },
  { name: "POINT", aliases: ["PO"], description: "Place a point object" },
  { name: "GRADIENT", aliases: ["GD"], description: "Gradient fill — GRADIENT <type> <colour> <colour> [angle] arms the hatch pick with a ramp: LINEAR, CYLINDER, INVCYLINDER, SPHERICAL or HEMISPHERICAL. GRADIENT alone reports the current ramp; HATCH <pattern> goes back to a pattern fill" },
  { name: "HATCH", aliases: ["H", "BHATCH"], description: "Hatch an enclosed area — pick a point and the boundary is detected, or pick a closed polyline; ANSI/ISO-style patterns with scale and angle. HATCH <pattern> [scale] [angle] presets, HATCH opens the pattern panel" },
  { name: "BOUNDARY", aliases: ["BPOLY"], description: "Pick a point inside an enclosed area — its outline is created as a closed polyline on the current layer, without fill" },
  { name: "HATCHEDIT", aliases: ["HE"], description: "Report the selected hatches and change nothing; HATCHEDIT <pattern> [scale] [angle] or HATCHEDIT APPLY sets them, HATCHEDIT REMOVE strips them" },
  { name: "WIPEOUT", aliases: ["WI", "WIPE"], description: "Mask drawing content behind a polygon frame" },
  { name: "TRIM", aliases: ["TR", "TRIM"], description: "Trim objects at cutting edges" },
  { name: "EXTEND", aliases: ["EX"], description: "Extend objects to boundary edges" },
  { name: "BREAK", aliases: ["BR"], description: "Break an object between two points" },
  { name: "FILLET", aliases: ["F"], description: "Fillet two lines, arcs or polyline segments with a tangent arc — type a radius at the prompt, R to re-prompt, T for Trim/No trim (FILLET R <radius>, FILLET NOTRIM)" },
  { name: "CHAMFER", aliases: ["CHA"], description: "Bevel two lines, arcs or polyline segments — type the distances at the prompt, D to re-prompt, T for Trim/No trim (CHAMFER <d1> <d2>, CHAMFER NOTRIM)" },
  { name: "TRIMMODE", aliases: [], description: "Trim mode for FILLET / CHAMFER / TRIM / EXTEND — 1 trims to the tangent points, 0 keeps the originals full length" },
  { name: "JOIN", aliases: ["J"], description: "Join collinear lines / polylines into one polyline" },
  { name: "EXPLODE", aliases: ["X"], description: "Explode polylines into individual segments" },
  { name: "STRETCH", aliases: ["S"], description: "Stretch objects through a crossing window" },
  { name: "DRAWORDER", aliases: ["DORD"], description: "Change the paint order of the selection — FRONT draws it over everything (control what hatches and wipes cover), BACK sends it behind" },
  { name: "ALIGN", aliases: ["AL"], description: "Move + rotate objects onto a two-point alignment" },
  { name: "MATCHLAYER", aliases: ["ML", "LAYMCH"], description: "Move objects onto the source object's layer" },
  { name: "ARRAY", aliases: ["AR"], description: "Rectangular array: rows, columns, row & column spacing" },
  { name: "LENGTHEN", aliases: ["LEN"], description: "Stretch the end of a line/arc/polyline — click and drag, or LENGTHEN <total> / LENGTHEN D <delta>" },
  { name: "DIVIDE", aliases: ["DIV"], description: "Divide a line/arc/polyline into N equal segments and place point objects" },
  { name: "MEASURE", aliases: ["ME"], description: "Place point objects at fixed intervals along a line/arc/polyline" },
  { name: "DDEDIT", aliases: ["ED", "TEXTEDIT"], description: "Edit the text content of a picked TEXT / MTEXT object" },
  { name: "LAYISO", aliases: ["LAYISOLATE"], description: "Isolate the layer of the picked object — hide every other layer (LAYUNISO restores)" },
  { name: "LAYUNISO", aliases: [], description: "Restore the layers hidden by LAYISO" },
  { name: "HIDEOBJECTS", aliases: ["HIDEOBJ"], description: "Hide the selected objects; they are skipped by rendering, picking and snapping (ENDISOLATE restores)" },
  { name: "ISOLATEOBJECTS", aliases: ["ISOLATE"], description: "Hide every object except the selection (ENDISOLATE restores)" },
  { name: "ENDISOLATE", aliases: ["UNISOLATE", "SHOWALL"], description: "Restore every hidden and isolated object and layer" },
  { name: "LAYOFF", aliases: [], description: "Turn off the layer of the picked object" },
  { name: "LAYLCK", aliases: [], description: "Lock the layer of the picked object" },
  { name: "LAYUNLCK", aliases: ["LAYUNLOCK"], description: "Unlock the layer of the picked object" },
  { name: "MLEADER", aliases: ["MLD", "LE", "LEADER"], description: "Draw a leader line with annotation text: arrow point → landing end → type the text" },
  { name: "QSELECT", aliases: ["QSI"], description: "Quick select by type and property with operators — QSELECT opens the dialog; QSELECT ALL · TYPE · LAYER · COLOR · LINETYPE · LINEWEIGHT · TEXT on the command line" },
  { name: "FILTER", aliases: [], description: "Selection filter — restrict clicking and window/crossing selection to chosen entity types and property criteria combined with AND/OR groups; save named filters (FILTER <name> applies one, FILTER SAVE <name> saves the current one, FILTER CLEAR resets)" },
  { name: "PREVIOUS", aliases: ["PREV"], description: "Restore the previous selection set (P at a Select objects prompt, SELECT PREVIOUS)" },
  { name: "SELECTSIMILAR", aliases: ["SELSIM"], description: "Select objects matching the selected set by type, layer, colour, linetype or lineweight" },
  { name: "SELECTIONCYCLING", aliases: ["SELCYCLE"], description: "Choose which overlapping object is selected at the cursor (Ctrl+W); Ctrl+click cycles them one at a time" },
  { name: "FENCE", aliases: ["FE"], description: "Select objects crossed by a fence polyline — click fence points, Enter / right-click to finish" },
  { name: "LASSO", aliases: ["LSO"], description: "Freehand loop selection — press and drag to draw the loop; left-to-right is window, right-to-left is crossing" },
  { name: "ARRAYPOLAR", aliases: ["ARP"], description: "Create a polar array around a centre point; choose item count, sweep angle and whether items rotate" },
  { name: "ARRAYPATH", aliases: ["ARPATH"], description: "Place copies of the selection along a LINE, polyline, ARC or CIRCLE path; choose item count and whether copies align to the path tangent" },
  { name: "PEDIT", aliases: ["PE"], description: "Edit polylines: PEDIT J (join selection) · PEDIT C (close) · PEDIT O (open) · PEDIT R (reverse) · PEDIT W <width>" },
  { name: "CAL", aliases: ["QUICKCALC", "QC"], description: "Evaluate an expression: CAL 2*PI*25 · sin/cos/tan (degrees) · sqrt/abs/round/min/max" },
  { name: "FIND", aliases: ["FIND"], description: "Find and replace text in the drawing" },
  { name: "VIEW", aliases: ["V"], description: "Named views: VIEW S <name> saves, VIEW R <name> restores" },
  { name: "LAYERSTATE", aliases: ["LAS", "LAYSTATE"], description: "Layer states: LAYERSTATE S|R <name>" },
  { name: "OVERKILL", aliases: ["OVERKILL"], description: "Remove duplicate / overlapping entities" },
  { name: "CENTERMARK", aliases: ["CMARK"], description: "Center mark on selected circles" },
  { name: "CENTERLINE", aliases: ["CLINE"], description: "Centerline between two selected parallel lines" },
  { name: "PURGELAYERS", aliases: ["PURLAY"], description: "Purge unused empty layers" },
  { name: "LAYSEL", aliases: ["SELLAYER"], description: "Select all on current/given layer" },
  { name: "TYPESEL", aliases: ["SELTYPE"], description: "Select all of a type (TYPESEL CIRCLE)" },
  { name: "EXPORTSEL", aliases: ["WBLOCKSEL"], description: "Export selection bounds to clipboard JSON" },
  { name: "DWGPROPS", aliases: ["DRAWINGPROPS"], description: "Drawing properties summary" },
  { name: "CENSUS", aliases: ["ENTCOUNT"], description: "Entity counts by type" },
  { name: "REGENALL", aliases: [], description: "Force full regen/redraw" },
  { name: "CLRSEL", aliases: ["SELCLR"], description: "Clear selection set" },
  { name: "SELECTALL", aliases: ["SELALL"], description: "Select every visible object" },
  { name: "LAYCUR", aliases: ["SETCURLAYER"], description: "Set current layer from selection" },
  { name: "CHPROP", aliases: ["CHANGEPROP"], description: "CHPROP LA <layer> | C <aci> | LT <linetype>" },
  { name: "SOLID", aliases: ["SO"], description: "Solid fill from selection bbox or 3–4 points" },
  { name: "LENGTH", aliases: ["TOTALLEN"], description: "Total length of selected linear objects" },
  { name: "COUNT", aliases: ["SELCOUNT"], description: "Count selected objects by type" },
  { name: "BBOX", aliases: ["BOUNDINGBOX"], description: "Draw bounding box of selection" },
  { name: "TORIENT", aliases: ["TEXTROT"], description: "Set rotation of selected TEXT (degrees)" },
  { name: "SETBYLAYER", aliases: ["BYLAYER"], description: "Reset selection properties to ByLayer" },
  { name: "MULTIPLE", aliases: ["MULTI"], description: "Repeat previous command until Esc" },
  { name: "SCALETEXT", aliases: ["STEXT"], description: "Scale height of selected TEXT/MTEXT" },
  { name: "TCASE", aliases: ["TEXTCASE"], description: "Change selected text case: TCASE UPPER | LOWER | TITLE | SENTENCE" },
  { name: "TREPLACE", aliases: ["TEXTREPLACE"], description: "Find and replace inside selected text: TREPLACE old|new" },
  { name: "TCOUNT", aliases: ["TEXTNUMBER"], description: "Number selected text in reading order: TCOUNT [start] [step] [prefix] [suffix]" },
  { name: "SNAPSEL", aliases: ["SNAPTOGRID"], description: "Round the selection's coordinates to a grid step: SNAPSEL [step]" },
  { name: "ALIGNCX", aliases: [], description: "Centre selected objects on the selection's vertical centre line" },
  { name: "ALIGNCY", aliases: [], description: "Centre selected objects on the selection's horizontal centre line" },
  { name: "CIRCLE2PL", aliases: ["CIRCLETOPL"], description: "Convert selected circles to closed polylines: CIRCLE2PL [segments]" },
  { name: "PL2POINTS", aliases: ["VERTEXPOINTS"], description: "Place POINT objects at every vertex of the selected polylines/lines" },
  { name: "JUSTIFYTEXT", aliases: ["JTEXT"], description: "JUSTIFYTEXT L|C|R" },
  { name: "COPYTOLAYER", aliases: ["COPY2LAY"], description: "Copy selection onto another layer" },
  { name: "LAYMOV", aliases: ["MOVETOLAYER"], description: "Move selection to a layer" },
  { name: "AREASEL", aliases: ["AREASEL"], description: "Area of selected closed shapes" },
  { name: "REVERSEPL", aliases: ["REVPL"], description: "Reverse selected polylines" },
  { name: "CLOSEPL", aliases: ["PLCLOSE"], description: "Close selected polylines" },
  { name: "OPENPL", aliases: ["PLOPEN"], description: "Open selected polylines" },
  { name: "MARKMID", aliases: ["MIDPTS"], description: "POINT at segment midpoints" },
  { name: "MARKINT", aliases: ["INTPTS"], description: "POINT at segment intersections" },
  { name: "MOVEBY", aliases: ["MVD"], description: "MOVEBY <dx> <dy> nudge selection" },
  { name: "SCALEBY", aliases: ["SCBY"], description: "SCALEBY <factor> about selection center" },
  { name: "ROTATEBY", aliases: ["ROBY"], description: "ROTATEBY <deg> about selection center" },
  { name: "MIRRORX", aliases: ["MX"], description: "Mirror about horizontal through center" },
  { name: "MIRRORY", aliases: ["MY"], description: "Mirror about vertical through center" },
  { name: "ALIGNL", aliases: ["ALLEFT"], description: "Align left edges" },
  { name: "ALIGNR", aliases: ["ALRIGHT"], description: "Align right edges" },
  { name: "ALIGNT", aliases: ["ALTOP"], description: "Align top edges" },
  { name: "ALIGNB", aliases: ["ALBOTTOM"], description: "Align bottom edges" },
  { name: "DISTRIBUTE", aliases: ["DISTR"], description: "DISTRIBUTE X|Y even spacing" },
  { name: "DIMALIGNED", aliases: ["DAL"], description: "Place an aligned dimension with two measured points and a line location" },
  { name: "DIMLINEAR", aliases: ["DLI"], description: "Place a horizontal or vertical dimension" },
  { name: "DIMANGULAR", aliases: ["DAN", "DIMANG"], description: "Angular dimension from a vertex and two rays" },
  { name: "DIMARC", aliases: ["DAR"], description: "Arc-length dimension on a picked arc" },
  { name: "DIMDIAMETER", aliases: ["DDI", "DIMDIA"], description: "Diameter dimension on a circle" },
  { name: "DIMRADIUS", aliases: ["DIMRAD", "DRA"], description: "Radial dimension: pick a circle or arc and place an R<radius> dimension from the centre to the picked edge" },
  { name: "DIMCENTER", aliases: ["DCE"], description: "Center mark on a circle or arc" },
  { name: "DIMORDINATE", aliases: ["DIMORD", "DOR"], description: "Ordinate dimension: pick a feature point, then the leader end — X or Y coordinate from the drawing origin" },
  { name: "DIMCONTINUE", aliases: ["DCO", "DIMCONT"], description: "Continue a dimension from the last one" },
  { name: "DIMBASELINE", aliases: ["DBA", "DIMBASE"], description: "Baseline dimension from the last one" },
  { name: "DETAILCATALOG", aliases: ["DETCAT"], description: "Place the built-in detail components (brick, block, joint, deck, bolt, angle) as real geometry on a DETAILS layer" },
  { name: "DIMSTYLE", aliases: ["D", "DST", "DSTYLE"], description: "Open the Dimension Style Manager: text height, tick size, precision, suffix, measurement factor — apply to all or selected dimensions" },
  { name: "DIMUPDATE", aliases: ["DIMUPD"], description: "Re-render the selected dimensions with their current style (re-measured)" },
  { name: "TABLE", aliases: ["TB"], description: "Insert a drawing table (rows × columns grid)" },
  { name: "TABLEEDIT", aliases: ["TEDIT"], description: "Edit a cell of the selected table: TABLEEDIT <row> <column> <text>" },
  { name: "TABLEADDROW", aliases: [], description: "Insert a row in the selected table (after row <n>, or at the end)" },
  { name: "TABLEDELROW", aliases: [], description: "Delete a row from the selected table (row <n>, or the last row)" },
  { name: "TABLEADDCOL", aliases: [], description: "Insert a column in the selected table (after column <n>, or at the end)" },
  { name: "TABLEDELCOL", aliases: [], description: "Delete a column from the selected table (column <n>, or the last column)" },
  { name: "TABLESTYLE", aliases: [], description: "Set the selected table's text height and header row" },
  { name: "IMPORT", aliases: ["IMP"], description: "Merge a DWG / DXF file into the current drawing" },
  { name: "BLOCK", aliases: ["B", "BMAKE"], description: "Create a native block definition from the selected objects (base point, name); they become one reference" },
  { name: "BEDIT", aliases: ["BE"], description: "Edit a block definition in place — the model is hidden, the definition's objects are edited, BCLOSE saves it back so every reference updates" },
  { name: "BCLOSE", aliases: ["BC"], description: "Close the BEDIT session, saving the edited definition; BCLOSE DISCARD abandons it" },
  { name: "DYNPARAM", aliases: ["DP"], description: "Author dynamic-block parameters on a block: LINEAR / ROTATION / FLIP / VISIBILITY / LOOKUP / LIST / REMOVE — parameters get grips on placed references and in the block editor" },
  { name: "DYNVIS", aliases: [], description: "In a BEDIT session: DYNVIS <state> hides the selection in that visibility state; DYNVIS <state> SHOW unhides it (or everything, with no selection)" },
  { name: "XATTACH", aliases: ["XA"], description: "Attach an external drawing as a separate reference (not merged into this drawing)" },
  { name: "XOVERLAY", aliases: ["XO"], description: "Overlay an external drawing (not propagated to drawings that reference this one)" },
  { name: "XSTATUS", aliases: ["XST"], description: "List native external references with status, path and nesting level" },
  { name: "XRELOAD", aliases: ["XRL"], description: "Reload a reference from a file and report what changed" },
  { name: "XUNLOAD", aliases: ["XUL"], description: "Unload a reference's geometry but keep its definition" },
  { name: "XDETACHN", aliases: ["XDN"], description: "Detach a native reference and its nested references" },
  { name: "XPATH", aliases: [], description: "XPATH <name> REL|ABS — store the reference path relative or absolute" },
  { name: "NATIVEBLOCKS", aliases: ["NBLK"], description: "ON/OFF: open DWG/DXF with block references kept native (experimental, applies to the next file opened)" },
  { name: "INSERT", aliases: ["I", "DDINSERT", "-INSERT"], description: "Insert a block from the library (scale, rotation) or a drawing file as a block" },
  { name: "WBLOCK", aliases: ["W"], description: "Write the selected objects (or a library block) to a DXF file" },
  { name: "BLOCKLIB", aliases: ["BLOCKS", "BLIB"], description: "Block library: list, insert, rename, delete, export" },
  { name: "SVGIMPORT", aliases: ["SVG"], description: "Import an SVG file as polylines and circles" },
  { name: "FIELD", aliases: ["FLD"], description: "Insert text computed from the drawing (date, name, length, area...)" },
  { name: "DWGOPEN", aliases: [], description: "Open DWG / DXF drawings as new tabs in this editor (LibreDWG reader worker)" },
  { name: "PDFTODWG", aliases: ["PDFDWG", "PDF2DWGFILE"], description: "PDF → DWG in one step: pick a vector PDF and pages, download .dwg (a zip for several pages) — converted locally, nothing is uploaded" },
  { name: "PDFIN", aliases: ["PDFIMPORT", "PDF2DWG"], description: "Convert a vector PDF into an editable drawing — parsed locally, the PDF is not uploaded; then QSAVE (DXF) or DWGSAVE (DWG). PDFIN N converts page N" },
  { name: "DWGJSONIMP", aliases: ["JSONDUMP"], description: "Re-import a dwg2json database dump into the editor (JSON round trip)" },
  { name: "DWGREWRITE", aliases: ["SAVETODXF"], description: "Re-save the drawing through the DXF writer" },
  { name: "DWG2JSON", aliases: [], description: "Dump the full drawing database as JSON" },
  { name: "DWG2SVG", aliases: [], description: "Flattened 2D vector export with per-entity colors" },
  { name: "DWG2GEOJSON", aliases: [], description: "Points / lines / polygons GeoJSON in drawing coordinates" },
  { name: "DWG2PS", aliases: [], description: "EPS export via moveto/lineto/arc — prints anywhere" },
  { name: "DWGAUDIT", aliases: [], description: "Drawing integrity report: zero-length geometry, dangling references and entity counts" },
  { name: "DWGTABLES", aliases: [], description: "Browse the LAYER / LTYPE / STYLE / DIMSTYLE tables" },
  { name: "DWGCENSUS", aliases: [], description: "Count entities by type in model space" },
  { name: "DWGTHUMB", aliases: ["DWGBMP"], description: "Extract the embedded preview bitmap from a DWG file" },
  { name: "KS", aliases: ["ALIASEDIT", "ALIASES", "SHORTCUTS"], description: "Edit command aliases (abbreviations)" },
  /* ── Parametric tab: one-shot geometric + dimensional constraints ── */
  { name: "AUTOCONSTRAIN", aliases: ["ACON"], description: "Detect and exactify near-horizontal / vertical / concentric relations" },
  { name: "FIX", aliases: ["CONSTRAINTFIX"], description: "Pin objects — edits are refused until UNFIX" },
  { name: "UNFIX", aliases: ["CONSTRAINTUNFIX"], description: "Release the FIX constraint on picked objects" },
  { name: "HORIZONTAL", aliases: [], description: "Force the picked line level" },
  { name: "VERTICAL", aliases: [], description: "Force the picked line plumb" },
  { name: "PERPENDICULAR", aliases: ["PERP"], description: "Make the second line perpendicular to the first" },
  { name: "PARALLEL", aliases: ["PAR"], description: "Make the second line parallel to the first" },
  { name: "TANGENT", aliases: ["TAN"], description: "Translate the line so it touches the circle exactly" },
  { name: "CONCENTRIC", aliases: ["CENC"], description: "Snap the second circle onto the first one's center" },
  { name: "COINCIDENT", aliases: ["COINC"], description: "Snap the second line's nearest endpoint onto the first" },
  { name: "SYMMETRIC", aliases: ["SYM"], description: "Mirror the first pick about the axis line picked second" },
  { name: "EQUAL", aliases: ["EQ"], description: "Equalize lengths / radii of two objects" },
  { name: "DCLINEAR", aliases: ["DCLIN"], description: "Set a line to an exact length" },
  { name: "DCRADIUS", aliases: ["DCRAD"], description: "Set a circle or arc to an exact radius" },
  { name: "DCDIAMETER", aliases: ["DCDIA"], description: "Set a circle or arc to an exact diameter" },
  { name: "DCANGULAR", aliases: ["DCANG"], description: "Set the angle between two lines" },
  { name: "ATTDEF", aliases: [], description: "Define an attribute for the next BLOCK: ATTDEF <tag> <x,y> [height] [default text]; ATTDEF LIST / ATTDEF CLEAR. Attributes are asked for when the block is inserted" },
  { name: "GCSOLVE", aliases: ["SOLVE"], description: "Re-solve every recorded constraint together (deterministic solver); reports degrees of freedom, redundant and conflicting relations" },
  { name: "GCADD", aliases: [], description: "Record a constraint on the selected objects and solve it: GCADD H|V|PAR|PERP|EQ|CONC|TAN, or GCADD LEN|RAD <value> / ANG <degrees>" },
  { name: "GCLIST", aliases: ["GCSTATUS"], description: "List the recorded constraints and whether they are satisfied" },
  { name: "GCDEL", aliases: [], description: "Delete one recorded constraint by its number from GCLIST (GCDEL 2); geometry is left as is" },
  { name: "GCCLEAR", aliases: [], description: "Forget every recorded constraint (geometry is left as is)" },
  { name: "CONSTRAINTBAR", aliases: ["CONBAR"], description: "Show or hide the FIX constraint markers" },
  { name: "DELCONSTRAINT", aliases: ["DELCON"], description: "Release every FIX constraint" },
  /* ── Express Tools tab ── */
  { name: "TXT2MTXT", aliases: ["TXT2MTEXT"], description: "Convert single-line TEXT into a wrapped MTEXT column" },
  { name: "EXPLODETEXT", aliases: ["XTEXT"], description: "Explode MTEXT back to plain TEXT" },
  { name: "TEXTFIT", aliases: ["TFIT"], description: "Squeeze or stretch a text's width factor to span two points" },
  { name: "ARCTEXT", aliases: ["ARCALIGNEDTEXT"], description: "Lay text characters along an arc or circle" },
  { name: "TEXTMASK", aliases: ["TMASK"], description: "Toggle a background mask behind text" },
  { name: "FLATTEN", aliases: ["FLAT"], description: "Set every object to Z = 0" },
  { name: "BREAKLINE", aliases: ["BRKLN"], description: "Draw a break line with the standard zig-zag symbol" },
  { name: "LAYMRG", aliases: ["LAYMERGE"], description: "Merge one layer into another and remove it" },
  { name: "LAYDEL", aliases: ["LAYDELETE"], description: "Delete a layer and everything on it" },
  { name: "LAYREN", aliases: ["LAYRENAME"], description: "Rename a layer: LAYREN <old> <new>" },
  { name: "LAYWALK", aliases: ["LWALK"], description: "Walk the drawing layer by layer" },
  { name: "LAYFRZ", aliases: ["LFRZ"], description: "Freeze the layers of the selected objects" },
  { name: "LAYTHW", aliases: ["LTHW"], description: "Thaw every frozen layer" },
  /* ── Collaborate tab ── */
  { name: "PUBLISH", aliases: ["PUB"], description: "Batch-write every open drawing to DWG" },
  { name: "SHAREVIEW", aliases: ["SHARE"], description: "Export the current view as a PNG" },
  { name: "DWGHISTORY", aliases: ["HISTORY"], description: "Session command history + undo depth" },
  { name: "CHECKSTANDARDS", aliases: ["CHKSTD"], description: "Audit layers / linetypes / text styles against the standard rules" },
  /* ── AI agent bridge ── */
  { name: "AGENT", aliases: ["AGENTBRIDGE", "BRIDGE", "ALPHACLI", "ALPHACODE"], description: "Open the AI Agent Bridge — let external AI clients (AlphaCLI / AlphaCode) run orders in this engine" },
];

const BG: Record<string, string> = {
  drafting: "#212830", // Drawing workspace dark charcoal
  black: "#000000",
  dark: "#1c2128",
  grey: "#808080",
  white: "#ffffff",
};

interface CadEngineApi {
  load(f: File): Promise<void>;
  /** Execute raw command-line text in this drawing (AI copilot bridge). */
  runCommandText(text: string): void;
  /** AI snapshot: active tool and entity count of this drawing. */
  aiSnapshot(): { tool: string; entityCount: number };
  close(): void;
  activate(): void;
  deactivate(): void;
  /** Switch this drawing to a paper layout by index (2D-27 sheets-panel click-through). False when the index is not a layout or a BEDIT session is open. */
  showLayout(index: number): boolean;
  isDirty(): boolean;
  markSaved(): void;
  copySelection(): boolean;
  pasteClip(at?: M.Pt): number;
  pasteOrig(): number;
  hasClip(): boolean;
  saveDxf(): void;
  saveDwg(): Promise<void>;
  fileName(): string;
  focus(): void;
  /** Run a ribbon action by id (shell A-menu / Quick Access toolbar → active drawing). */
  exec(action: string): void;
  /** Import LandXML CgPoints survey data into the current drawing. */
  importLandXml(f: File): Promise<void>;
}

interface EngineHooks {
  onDirty(d: boolean): void;
  onTitle(n: string): void;
  saveAll(): void;
  requestClose(): void;
}

interface DocTab {
  id: number;
  engine: CadEngineApi;
  page: HTMLDivElement;
  title: string;
  dirty: boolean;
}

let shell: HTMLDivElement | null = null;
let strip: HTMLDivElement | null = null;
let pagesEl: HTMLDivElement | null = null;
let picker: HTMLInputElement | null = null;
/** LandXML CgPoints import picker (LANDXMLIN command + app menu). */
let xmlPicker: HTMLInputElement | null = null;
let tabs: DocTab[] = [];
let active: DocTab | null = null;
let nextTabId = 1;
/** Shared cross-drawing clipboard (COPYCLIP in one tab, PASTECLIP in another). */
let clip: CadClip | null = null;

/* ═══════════════════════════════════════════════════════════════════════════
   Shell ribbon (multi-document interface). The ribbon lives ONCE at shell level:
   ribbon tabs row → active tab's panels → drawing file tabs → viewport.
   Every drawing contributes its own panel set; only the active drawing's
   panels are visible, and the ribbon tabs filter which panel groups show.
   ═══════════════════════════════════════════════════════════════════════════ */
const RIBBON_TABS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "home", label: "Home" },
  { id: "tools", label: "Tools" },
  { id: "insert", label: "Insert" },
  { id: "annotate", label: "Annotate" },
  { id: "parametric", label: "Parametric" },
  { id: "view", label: "View" },
  { id: "manage", label: "Manage" },
  { id: "output", label: "Output" },
  { id: "express", label: "Express Tools" },
  { id: "collaborate", label: "Collaborate" },
];
let ribbonTab = "home";
try {
  const saved = localStorage.getItem("obs.cad.ribbon.tab");
  if (saved && RIBBON_TABS.some((t) => t.id === saved)) ribbonTab = saved;
} catch { /* private browsing / storage blocked */ }
let ribbonStrip: HTMLDivElement | null = null;
let ribbonTabsRow: HTMLDivElement | null = null;
let ribbonActive: CadEngineApi | null = null;
/**
 * 2D-27: a sheets-panel click-through asked for a layout while the
 * drawing's tab was gone — the registry doc is re-mounted from its
 * serialised DXF (openCadLayout) and this is the layout to switch to
 * once that load finishes. Consumed (and cleared) at the end of
 * load(), only when the loaded file's name matches.
 */
let pendingLayout: { name: string; index: number } | null = null;
const ribbonEngines = new Map<CadEngineApi, HTMLDivElement>();

/** Ribbon minimize (double-click a tab) - the strip hides, the tab row stays, the drawing gets the space. */
let ribbonMinimized = false;
let ribbonLastAutoExpandAt = 0;
try { ribbonMinimized = localStorage.getItem("obs.cad.ribbon.min") === "1"; } catch { /* storage blocked */ }

function applyCadRibbonMinimized(min: boolean): void {
  ribbonMinimized = min;
  shell?.classList.toggle("cad-ribbon--min", min);
  try { localStorage.setItem("obs.cad.ribbon.min", min ? "1" : "0"); } catch { /* */ }
  // the drawing area changed size - let the canvas refit
  window.dispatchEvent(new Event("resize"));
}

/** Full screen: hide the drawing's side panel, command line, layout tabs and status bar. */
let cadFullscreenInstalled = false;
function installCadFullscreen(): void {
  if (cadFullscreenInstalled) return;
  cadFullscreenInstalled = true;
  const onChange = () => {
    document.querySelectorAll(".obs-cad-viewer.obs-cad-fs").forEach((n) => {
      n.classList.remove("obs-cad-fs", "obs-cad-fs--peek");
      n.querySelector(":scope > .obs-cad-fs-chip")?.remove();
    });
    const fe = ((document as any).fullscreenElement ?? (document as any).webkitFullscreenElement) as HTMLElement | null;
    if (fe && fe.classList.contains("obs-cad-viewer")) {
      fe.classList.add("obs-cad-fs");
      const chip = document.createElement("button");
      chip.className = "obs-cad-fs-chip";
      chip.textContent = "Show command bars";
      chip.title = "Show or hide the command line, status bar and side panel (Esc leaves full screen)";
      chip.onclick = () => {
        const peek = fe.classList.toggle("obs-cad-fs--peek");
        chip.textContent = peek ? "Hide command bars" : "Show command bars";
        window.dispatchEvent(new Event("resize"));
      };
      fe.appendChild(chip);
    }
    window.dispatchEvent(new Event("resize"));
  };
  document.addEventListener("fullscreenchange", onChange);
  document.addEventListener("webkitfullscreenchange", onChange as EventListener);
}

function applyRibbonTab(): void {
  ribbonStrip?.setAttribute("data-ribbon-tab", ribbonTab);
  ribbonTabsRow?.querySelectorAll<HTMLElement>("[data-ribtab]").forEach((b) =>
    b.classList.toggle("on", b.dataset.ribtab === ribbonTab),
  );
  try { localStorage.setItem("obs.cad.ribbon.tab", ribbonTab); } catch { /* */ }
}

function registerRibbonEngine(wrap: HTMLDivElement, engine: CadEngineApi): void {
  wrap.className = "cadrb-enginewrap";
  ribbonEngines.set(engine, wrap);
  if (ribbonStrip) ribbonStrip.appendChild(wrap);
}

function showRibbonEngine(wrap: HTMLDivElement, engine: CadEngineApi): void {
  ribbonActive = engine;
  if (!ribbonStrip) return;
  if (wrap.parentElement !== ribbonStrip) ribbonStrip.appendChild(wrap);
  for (const w of Array.from(ribbonStrip.children)) w.classList.toggle("on", w === wrap);
  applyRibbonTab();
}

let unregisterCadAliasEditorOpener: (() => void) | null = null;

function registerCadAliasApi(): void {
  loadCadAliases();
  unregisterCadAliasEditorOpener?.();
  const openEditor = () =>
    openCadAliasEditor(
      CAD_COMMANDS.map((c) => ({
        name: c.name,
        aliases: effectiveAliases(c.name, c.aliases),
        description: c.description,
      })),
    );
  unregisterCadAliasEditorOpener = registerCadAliasEditorOpener(openEditor);
}

/**
 * What an option letter means once ZOOM has asked for one.
 *
 * Kept as a pure function so the option table is pinned by a test: these
 * letters are answers to a prompt, never commands. E is EXTENTS here and
 * ERASE everywhere else, which is exactly the confusion this table prevents.
 */
export type CadZoomOption =
  | "extents" | "all" | "window" | "previous"
  | "in" | "out"
  | "left" | "right" | "mid" | "top" | "bottom"
  | "center" | "object" | "scale" | "dynamic";

/**
 * What an option means at the ZOOM prompt. A scale factor ("2", "2X", "0.5XP")
 * is not in this table because it carries a number: see cadZoomScaleFactor.
 */
export function cadZoomOption(option: string): CadZoomOption | null {
  const o = String(option ?? "").trim().toUpperCase();
  if (o === "E" || o === "EXTENTS") return "extents";
  if (o === "A" || o === "ALL") return "all";
  if (o === "W" || o === "WINDOW") return "window";
  if (o === "P" || o === "PREVIOUS") return "previous";
  if (o === "IN") return "in";
  if (o === "OUT") return "out";
  if (o === "L" || o === "LEFT") return "left";
  if (o === "R" || o === "RIGHT") return "right";
  if (o === "M" || o === "MID" || o === "MIDDLE") return "mid";
  if (o === "T" || o === "TOP") return "top";
  if (o === "B" || o === "BOTTOM") return "bottom";
  if (o === "C" || o === "CENTER" || o === "CENTRE") return "center";
  if (o === "O" || o === "OBJECT") return "object";
  if (o === "S" || o === "SCALE") return "scale";
  if (o === "D" || o === "DYNAMIC") return "dynamic";
  return null;
}

/**
 * A ZOOM scale factor: "2", "2X" or "2XP" (paper-space form, same factor here).
 * Returns null when the text is not a factor, so the caller can fall through to
 * the option table and then to "not an option here".
 */
/** What an option means at AutoCAD's "Select objects:" prompt. */
export type CadSelectOption =
  | "add" | "remove" | "previous" | "last" | "all"
  | "window" | "crossing" | "fence"
  | "window-polygon" | "crossing-polygon";

/**
 * The pick vocabulary AutoCAD accepts at "Select objects:". Typed at the prompt,
 * these letters select; they must never be dispatched as commands (R is REDO,
 * A is ARC, L is LINE, C is CIRCLE, W is WBLOCK, F is FILLET - typing one at a
 * prompt used to start that command).
 */
export function cadSelectOption(input: string): CadSelectOption | null {
  const t = String(input ?? "").trim().toUpperCase();
  if (t === "A" || t === "ADD") return "add";
  if (t === "R" || t === "REMOVE") return "remove";
  if (t === "P" || t === "PREVIOUS") return "previous";
  if (t === "L" || t === "LAST") return "last";
  if (t === "ALL") return "all";
  if (t === "W" || t === "WINDOW") return "window";
  if (t === "C" || t === "CROSSING") return "crossing";
  if (t === "F" || t === "FENCE") return "fence";
  if (t === "WP" || t === "WINDOWPOLYGON") return "window-polygon";
  if (t === "CP" || t === "CROSSINGPOLYGON") return "crossing-polygon";
  return null;
}

export function cadZoomScaleFactor(option: string): number | null {
  const m = String(option ?? "").trim().toUpperCase().match(/^([0-9]*\.?[0-9]+)\s*X?P?$/);
  if (!m) return null;
  const f = Number(m[1]);
  return Number.isFinite(f) && f > 0 ? f : null;
}

/**
 * The drawing command dispatcher of the mounted editor. The editor installs it
 * when its shell is built, so a palette row can run a command line without
 * knowing anything about the editor's internals.
 */
let cadRunCommand: ((line: string) => void) | null = null;
/** Set by the mounted editor: the open drawing's DXF text, for Export DXF. */
let cadDxfTextProvider: (() => { text: string; name: string; entities: number } | null) | null = null;

export function openCadViewer(file?: File): void {
  registerCadAliasApi();
  ensureShell();
  shell!.style.display = "flex";
  try {
    (window as any).__OBS_CTX__.features.cadOwnsEsc = () => !!shell && shell.style.display !== "none";
    // Palette rows that place real drawing geometry go through this: it runs
    // the command line exactly as typing it would, and reports whether the
    // editor was open to take it.
    (window as any).__OBS_CTX__.features.cadRun = (line: string) => {
      if (!shell || shell.style.display === "none" || !cadRunCommand) return false;
      cadRunCommand(line);
      return true;
    };
    // Keyboard ownership: while a drawing tab is active the BIM global shortcut
    // registry yields the drawing-editor shortcuts to this viewer (see shortcuts.ts).
    (window as any).__OBS_CTX__.features.cadOwnsKeys = () => !!active && !!shell && shell.style.display !== "none";
    // The drawings panel's Export DXF button goes through this: the open
    // drawing's own DXF text, the same bytes QSAVE writes, or null when no
    // drawing editor is open (the panel then falls back to the BIM engine).
    (window as any).__OBS_CTX__.features.cadDxfText = () => {
      if (!shell || shell.style.display === "none") return null;
      return cadDxfTextProvider?.() ?? null;
    };
  } catch {
    /* */
  }
  if (file) openFile(file);
  else if (!tabs.length) openBlank();
  active?.engine.focus();
}

export function closeCadViewer(): void {
  hideShell();
  unregisterCadAliasEditorOpener?.();
  unregisterCadAliasEditorOpener = null;
  // 2D-24: viewer-math's INSERT resolver points at this viewer's
  // resolvedDynOf — drop it so later bbox / pick / snap calls outside
  // the viewer fall back to the plain resolver, not a dead closure.
  M.setInsertResolver();
}

function byId(id: number): DocTab | null {
  return tabs.find((t) => t.id === id) ?? null;
}

function renderStrip(): void {
  if (!strip) return;
  strip.innerHTML =
    tabs
      .map(
        (t) =>
          `<button class="cadtab${t === active ? " on" : ""}" data-tab="${t.id}" title="${escapeHtml(t.title || "Drawing")}"><span class="cadtab__name">${escapeHtml(t.title || "Drawing")}</span><span class="cadtab__dirty"${t.dirty ? "" : ' style="display:none"'}>●</span><span class="cadtab__x" data-x="${t.id}" title="Close drawing">×</span></button>`,
      )
      .join("") + `<button class="cadtab cadtab--plus" data-plus title="Open drawing">+</button>`;
}

function activate(tab: DocTab | null): void {
  if (!tab || tab === active) {
    renderStrip();
    return;
  }
  if (active) active.engine.deactivate();
  active = tab;
  tab.engine.activate();
  renderStrip();
}

async function closeTab(tab: DocTab | null): Promise<void> {
  if (!tab) return;
  if (tab.engine.isDirty() && !(await confirmDialog("Unsaved changes", `"${tab.title}" has unsaved changes. Close without saving?`))) return;
  if (!tabs.includes(tab)) return; // already closed while the dialog was open
  tab.engine.deactivate();
  tab.page.remove();
  const wrap = ribbonEngines.get(tab.engine);
  if (wrap) {
    wrap.remove();
    ribbonEngines.delete(tab.engine);
  }
  tabs = tabs.filter((t) => t !== tab);
  if (active === tab) {
    active = null;
    if (tabs.length) activate(tabs[tabs.length - 1]);
    else hideShell();
  }
  if (ribbonActive === tab.engine) ribbonActive = tabs.find((t) => t.engine !== tab.engine)?.engine ?? null;
  renderStrip();
}

async function closeOthers(keep: DocTab): Promise<void> {
  for (const t of [...tabs]) if (t !== keep) await closeTab(t);
  activate(keep);
}

async function closeAll(): Promise<void> {
  for (const t of [...tabs]) await closeTab(t);
}

function saveAll(): void {
  for (const t of tabs) if (t.engine.fileName()) t.engine.saveDxf();
}

function hideShell(): void {
  if (shell) shell.style.display = "none";
  // If the AI panel was docked inside the CAD shell, send it back to the BIM
  // workspace so it never gets trapped in the hidden shell.
  releaseAiChatToDefaultHost();
  // Closing the last drawing must always leave a way back. When the editor was
  // opened from inside a workspace (File - New Drawing), the home screen was
  // never opened in that session, so hiding the shell used to leave a blank
  // page: no ribbon, no landing, and only a reload to get out.
  void import("../shell/home-screen").then((m) => m.showHome()).catch(() => { /* home unavailable: nothing to show */ });
}

/* ═══════════════════════════════════════════════════════════════════════════
   AI copilot bridge — the shared AI agent engine (3D workspace) docked in
   the 2D CAD shell. Toggle from the Quick Access toolbar (✦) or the ribbon
   "AI Copilot" group; the panel mounts with its own dock layout id and
   returns to the BIM workspace when the shell closes (hideShell).
   ═══════════════════════════════════════════════════════════════════════════ */
function toggleCadAi(): void {
  if (!shell) return;
  if (isAiChatVisible() && isAiChatCadHosted()) {
    closeAiChat();
    return;
  }
  openAiChatInHost(shell, { storageId: "ai-chat-cad", context: "cad" });
}

/** Open the AI copilot inside the shell and ask a prepared question
    (ribbon "AI: Drawing Info" button). */
function askCadAi(question: string): void {
  if (!shell) return;
  openAiChatInHost(shell, { storageId: "ai-chat-cad", context: "cad" });
  askAiChat(question);
}

/** AI tool bridge (get_cad_state): state of the 2D engine + active drawing. */
export function getCadAiState(): {
  open: boolean;
  drawing: string | null;
  dirty: boolean;
  tool: string | null;
  entityCount: number | null;
  ribbonTab: string;
} {
  if (!shell || shell.style.display === "none" || !ribbonActive) {
    return { open: false, drawing: null, dirty: false, tool: null, entityCount: null, ribbonTab };
  }
  const snap = ribbonActive.aiSnapshot();
  return {
    open: true,
    drawing: ribbonActive.fileName() || null,
    dirty: ribbonActive.isDirty(),
    tool: snap.tool,
    entityCount: snap.entityCount,
    ribbonTab,
  };
}

/** AI tool bridge (run_cad_command): run a command-line string in the active
    drawing exactly as if the user typed it. Returns ok=false with the reason
    when the engine is closed or the drawing rejected the text. */
export function runCadAiCommand(text: string): { ok: boolean; error?: string } {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return { ok: false, error: "No command text given." };
  if (!shell || shell.style.display === "none") return { ok: false, error: "The drawing editor is not open." };
  if (!ribbonActive) return { ok: false, error: "No active 2D drawing." };
  try {
    ribbonActive.runCommandText(trimmed);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** AI tool bridge (get_cad_commands): the full command catalog so external AI
    agents can discover every command name + alias they may run. */
export function getCadCommandCatalog(): { name: string; aliases: string[]; description: string }[] {
  return CAD_COMMANDS.map((c) => ({ name: c.name, aliases: [...c.aliases], description: c.description }));
}

/**
 * Sheets-panel click-through (2D-27): open the Drawing Editor on a
 * paper layout of the current CAD drawing, by index.
 *
 * Two paths. When the drawing's tab is alive (ribbonActive set — the
 * registry always tracks the active tab), the shell is simply re-shown
 * and the tab switched to the layout. When the tab is gone — the usual
 * case, since reaching a BIM-side panel means the drawing tab was
 * closed — the registry doc is re-mounted: it is serialised through
 * the DXF writer (the QSAVE path, which round-trips layouts and
 * viewports) and opened as a new tab, and the requested layout is
 * applied when that load finishes (pendingLayout). The re-mount keeps
 * every saved entity/layout/layer/block; undo history and other
 * non-serialised session state do not survive it.
 *
 * Returns ok=false when there is no current drawing, the index is not
 * a layout, or a BEDIT session is open (the viewer logs the BEDIT
 * refusal itself).
 */
export function openCadLayout(layoutIndex: number): { ok: boolean; error?: string } {
  const entry = getCurrentCadDoc();
  if (!entry) return { ok: false, error: "No CAD drawing is open — open a drawing in the Drawing Editor first." };
  if (layoutIndex < 0 || layoutIndex >= (entry.doc.layouts?.length ?? 0)) {
    return { ok: false, error: "That layout no longer exists — reopen the Sheets panel." };
  }
  if (ribbonActive) {
    openCadViewer();
    if (!ribbonActive.showLayout(layoutIndex)) {
      return { ok: false, error: "That layout could not be shown — a BEDIT session may be open (close it with BCLOSE first)." };
    }
    return { ok: true };
  }
  // Tab-restore path: re-mount the registry doc from its serialised DXF.
  let text: string;
  try {
    text = writeDxf(entry.doc);
  } catch (err) {
    return { ok: false, error: `Could not reopen the drawing: ${err instanceof Error ? err.message : String(err)}` };
  }
  const fileName = /\.dxf$/i.test(entry.name) ? entry.name : `${entry.name || "drawing"}.dxf`;
  // openFile activates a same-title tab instead of loading — then no
  // load runs to consume the pending request, so switch directly on
  // that tab's engine.
  const existing = tabs.find((t) => t.title.toLowerCase() === fileName.toLowerCase());
  if (existing) {
    openCadViewer(new File([text], fileName, { type: "text/plain" }));
    if (!existing.engine.showLayout(layoutIndex)) {
      return { ok: false, error: "That layout could not be shown — a BEDIT session may be open (close it with BCLOSE first)." };
    }
    return { ok: true };
  }
  pendingLayout = { name: fileName, index: layoutIndex };
  openCadViewer(new File([text], fileName, { type: "text/plain" }));
  return { ok: true };
}

function openTabMenu(x: number, y: number, tab: DocTab): void {
  document.querySelectorAll(".obs-cad-shell .cadmenu").forEach((m) => m.remove());
  const menu = document.createElement("div");
  menu.className = "cadmenu";
  menu.style.cssText = `position:fixed;left:${x}px;top:${y}px;z-index:10060`;
  const item = (label: string, fn: () => void) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.onclick = () => {
      menu.remove();
      fn();
    };
    menu.appendChild(b);
  };
  item("Save", () => tab.engine.saveDxf());
  item("Save All", () => saveAll());
  item("Close", () => closeTab(tab));
  item("Close Others", () => closeOthers(tab));
  item("Close All", () => closeAll());
  shell!.appendChild(menu);
  const off = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(x, window.innerWidth - off.width - 8)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - off.height - 8)}px`;
  setTimeout(() => {
    const done = (ev: MouseEvent) => {
      if (!menu.contains(ev.target as Node)) {
        menu.remove();
        document.removeEventListener("mousedown", done);
      }
    };
    document.addEventListener("mousedown", done);
  }, 0);
}

/** Drawing application menu — the red "A" button dropdown. Dispatches to the
 *  active drawing's engine (shell-level actions like New/Save All stay here). */
function openAppMenu(anchor: HTMLElement): void {
  document.querySelectorAll(".obs-cad-shell .cadmenu").forEach((m) => m.remove());
  const menu = document.createElement("div");
  menu.className = "cadmenu";
  menu.style.cssText = "position:fixed;z-index:10060;min-width:210px";
  const item = (label: string, fn: () => void) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.onclick = () => {
      menu.remove();
      fn();
    };
    menu.appendChild(b);
  };
  const sep = () => {
    const s = document.createElement("div");
    s.className = "cadmenu__sep";
    menu.appendChild(s);
  };
  item("New Drawing", () => openBlank());
  item("Open…", () => picker!.click());
  sep();
  item("Save DXF", () => ribbonActive?.exec("save-dxf"));
  item("Save DWG…", () => ribbonActive?.exec("save-dwg"));
  item("Save All", () => saveAll());
  item("Plot…", () => ribbonActive?.exec("plot"));
  sep();
  item("Export SVG", () => ribbonActive?.exec("svg"));
  item("Export Measurements CSV", () => ribbonActive?.exec("csv"));
  item("Export Entity Data (CSV)", () => ribbonActive?.exec("dataextract"));
  item("Import LandXML CgPoints…", () => ribbonActive?.exec("landxmlin"));
  item("Convert PDF to Drawing…", () => openPdfImportPicker());
  item("Quantity Takeoff (CSV)", () => ribbonActive?.exec("takeoff"));
  item("Drawing Information", () => ribbonActive?.exec("info"));
  sep();
  item("Close Drawing", () => ribbonActive?.exec("close"));
  shell!.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  const off = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(r.left, window.innerWidth - off.width - 8)}px`;
  menu.style.top = `${Math.min(r.bottom + 4, window.innerHeight - off.height - 8)}px`;
  setTimeout(() => {
    const done = (ev: MouseEvent) => {
      if (!menu.contains(ev.target as Node)) {
        menu.remove();
        document.removeEventListener("mousedown", done);
      }
    };
    document.addEventListener("mousedown", done);
  }, 0);
}

/** Quick Access Toolbar preferences are shell-level and shared by all open drawings. */
const CAD_QAT_PREF_KEY = "obs.cad.qat.hidden.v1";
const CAD_QAT_LABELS: Readonly<Record<string, string>> = {
  open: "Open drawing", "save-dxf": "Save DXF", plot: "Plot / PDF",
  undo: "Undo", redo: "Redo", ext: "Zoom extents", ai: "AI Copilot",
};
function readCadQatHidden(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(CAD_QAT_PREF_KEY) ?? "[]");
    if (Array.isArray(raw)) return new Set(raw.filter((v): v is string => typeof v === "string" && v in CAD_QAT_LABELS));
  } catch { /* storage unavailable or corrupt preferences */ }
  return new Set();
}
function applyCadQatPreferences(): void {
  if (!shell) return;
  const hidden = readCadQatHidden();
  shell.querySelectorAll<HTMLButtonElement>(".cad-qat [data-qat]").forEach((button) => {
    button.hidden = hidden.has(button.dataset.qat ?? "");
  });
}
/** Right-click the Quick Access Toolbar to choose which shortcuts remain visible. */
function openCadQatCustomization(anchor: HTMLElement): void {
  shell?.querySelectorAll(".cadmenu").forEach((node) => node.remove());
  const menu = document.createElement("div");
  menu.className = "cadmenu";
  menu.setAttribute("role", "menu");
  menu.style.cssText = "position:fixed;z-index:10070;min-width:220px;padding:8px";
  const heading = document.createElement("div");
  heading.textContent = "Quick Access Toolbar";
  heading.style.cssText = "font-weight:700;padding:5px 8px 8px;color:#cbd5e1";
  menu.appendChild(heading);
  const hidden = readCadQatHidden();
  for (const [action, label] of Object.entries(CAD_QAT_LABELS)) {
    const row = document.createElement("label");
    row.style.cssText = "display:flex;align-items:center;gap:9px;padding:6px 8px;cursor:pointer";
    const check = document.createElement("input");
    check.type = "checkbox";
    check.checked = !hidden.has(action);
    check.addEventListener("change", () => {
      if (check.checked) hidden.delete(action); else hidden.add(action);
      try { localStorage.setItem(CAD_QAT_PREF_KEY, JSON.stringify([...hidden])); } catch {
        cadToast("warning", "Toolbar preference could not be saved in this browser.");
      }
      applyCadQatPreferences();
    });
    const text = document.createElement("span");
    text.textContent = label;
    row.append(check, text);
    menu.appendChild(row);
  }
  const reset = document.createElement("button");
  reset.type = "button";
  reset.textContent = "Restore default toolbar";
  reset.style.cssText = "display:block;width:100%;margin-top:7px;padding:7px 9px";
  reset.addEventListener("click", () => {
    try { localStorage.removeItem(CAD_QAT_PREF_KEY); } catch { /* storage blocked */ }
    applyCadQatPreferences();
    menu.remove();
  });
  menu.appendChild(reset);
  shell?.appendChild(menu);
  const rect = anchor.getBoundingClientRect();
  const bounds = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - bounds.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - bounds.height - 8))}px`;
  const close = (event: MouseEvent) => {
    if (!menu.contains(event.target as Node) && event.target !== anchor) {
      menu.remove();
      document.removeEventListener("mousedown", close);
    }
  };
  setTimeout(() => document.addEventListener("mousedown", close), 0);
}

function ensureShell(): void {
  if (shell) return;
  shell = document.createElement("div");
  shell.className = "obs-cad-shell";
  shell.id = "obs-cad-shell";
  shell.setAttribute("data-obs-own-wheel", "");
  shell.style.cssText =
    "position:fixed;inset:0;z-index:10050;display:none;flex-direction:column;background:#151a23;color:#e5e7eb;font:12px/1.35 system-ui,sans-serif";
  const tabstripStyle =
    "display:flex;align-items:flex-end;gap:2px;padding:6px 8px 0;background:#0b0d12;border-bottom:1px solid #2a3140;overflow-x:auto;scrollbar-width:thin;flex:none;min-height:34px";
  const qatBtn = (icon: IconName, action: string, title: string, flip = false) =>
    `<button data-qat="${action}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">` +
    (flip ? `<span class="qat-flip">${svgIcon(icon)}</span>` : svgIcon(icon)) +
    `</button>`;
  shell.innerHTML =
    `<style>${CAD_CSS}</style>` +
    // Drawing editor chrome: ribbon tabs row → ribbon panels → drawing file tabs → viewport
    `<div class="cad-chrome">` +
    `<div class="cad-ribbon-tabs" data-r="ribbontabs">` +
    `<button class="cad-appmenu" data-r="appmenu" title="Application menu" aria-label="Application menu">A</button>` +
    RIBBON_TABS.map((t) => `<button class="cad-ribtab" data-ribtab="${t.id}">${t.label}</button>`).join("") +
    `<div class="cad-qat">` +
    qatBtn("folder", "open", "Open a DWG or DXF drawing") +
    qatBtn("save", "save-dxf", "Save DXF (QSAVE)") +
    qatBtn("print", "plot", "Plot to PDF / paper") +
    qatBtn("undo", "undo", "Undo (Ctrl+Z)") +
    qatBtn("undo", "redo", "Redo (Ctrl+Y)", true) +
    qatBtn("fit", "ext", "Zoom extents (Z E)") +
    qatBtn("generative", "ai", "AI Copilot — ask questions or run commands in this drawing") +
    `</div></div>` +
    `<div class="cadrb-strip" data-r="ribbonstrip"></div>` +
    `<div data-r="tabstrip" role="tablist" aria-label="Open drawings" style="${tabstripStyle}"></div>` +
    `</div>` +
    `<div data-r="pages" style="display:flex;flex:1;min-height:0;position:relative;overflow:hidden"></div>`;
  document.body.appendChild(shell);
  strip = shell.querySelector<HTMLDivElement>("[data-r=tabstrip]")!;
  pagesEl = shell.querySelector<HTMLDivElement>("[data-r=pages]")!;
  ribbonStrip = shell.querySelector<HTMLDivElement>("[data-r=ribbonstrip]")!;
  ribbonTabsRow = shell.querySelector<HTMLDivElement>("[data-r=ribbontabs]")!;
  // The CAD shell is fullscreen (position:fixed;inset:0;z-index:10050) and
  // covers the app ribbon — including the account button, whose hit area
  // landed under the CAD tab strip. Mount a copy here so Sign in stays
  // reachable from the drawing editor.
  void import("./cloud-account").then((m) => m.mountAccountButton(ribbonTabsRow!)).catch(() => { /* account UI unavailable */ });
  applyCadQatPreferences();
  const qat = shell.querySelector<HTMLDivElement>(".cad-qat");
  qat?.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    openCadQatCustomization(qat);
  });
  applyRibbonTab();
  shell.classList.toggle("cad-ribbon--min", ribbonMinimized);
  installCadFullscreen();
  ribbonTabsRow.addEventListener("dblclick", (e) => {
    const target = e.target as HTMLElement;
    const onTab = !!target.closest("[data-ribtab]");
    // only a tab or the empty part of the tab row collapses the ribbon (not the A menu or quick-access buttons)
    if (!onTab && target !== ribbonTabsRow) return;
    const d = resolveDblClick({ minimized: ribbonMinimized, lastAutoExpandAt: ribbonLastAutoExpandAt, now: Date.now(), onTab });
    ribbonLastAutoExpandAt = d.lastAutoExpandAt;
    if (d.minimize !== ribbonMinimized) applyCadRibbonMinimized(d.minimize);
  });
  ribbonTabsRow.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const rib = target.closest<HTMLElement>("[data-ribtab]");
    if (rib) {
      ribbonTab = rib.dataset.ribtab!;
      applyRibbonTab();
      if (ribbonMinimized) {
        // a single click on a tab while collapsed re-opens the ribbon on that tab
        ribbonLastAutoExpandAt = Date.now();
        applyCadRibbonMinimized(false);
      }
      return;
    }
    const q = target.closest<HTMLElement>("[data-qat]");
    if (q) {
      const a = q.dataset.qat!;
      if (a === "open") picker!.click();
      else if (a === "ai") toggleCadAi();
      else ribbonActive?.exec(a);
    }
  });
  shell.querySelector<HTMLButtonElement>("[data-r=appmenu]")!.addEventListener("click", (e) => {
    e.stopPropagation();
    openAppMenu(e.currentTarget as HTMLElement);
  });

  picker = document.createElement("input");
  picker.type = "file";
  // .bak / .sv$ are drawing workspace drawing backups (openable like native CAD); .xml
  // routes to the LandXML CgPoints importer; .pdf converts a vector PDF into a drawing (PDFIN).
  const DRAWING_ACCEPT = ".dxf,.dwg,.bak,.sv$,.xml";
  picker.accept = DRAWING_ACCEPT + ",.pdf"; // .pdf -> PDFIN (vector PDF to drawing)
  picker.multiple = true;
  picker.style.cssText = "display:none";
  picker.onchange = () => {
    for (const f of [...(picker!.files ?? [])]) openFile(f);
    picker!.value = "";
  };
  shell.appendChild(picker);

  xmlPicker = document.createElement("input");
  xmlPicker.type = "file";
  xmlPicker.accept = ".xml";
  xmlPicker.multiple = true;
  xmlPicker.style.cssText = "display:none";
  xmlPicker.onchange = () => {
    for (const f of [...(xmlPicker!.files ?? [])]) openFile(f);
    xmlPicker!.value = "";
  };
  shell.appendChild(xmlPicker);

  // Drag & drop: the empty state promises "Drop DWG or DXF file here", so the
  // shell accepts .dwg/.dxf drops anywhere over the editor (multi-file too).
  // drawing workspace backup extensions (.bak, .sv$) open like native CAD; LandXML .xml
  // files import their CgPoints into the active drawing; .pdf converts a vector PDF
  // into an editable drawing (PDFIN) — parsed locally, nothing is uploaded.
  shell.addEventListener("dragover", (e) => e.preventDefault());
  shell.addEventListener("drop", (e) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer?.files ?? []).filter((f) =>
      /\.(dwg|dxf|bak|sv\$|xml|pdf)$/i.test(f.name),
    );
    for (const f of files) openFile(f);
  });

  strip.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const x = t.closest<HTMLElement>("[data-x]");
    if (x) {
      closeTab(byId(Number(x.dataset.x)));
      return;
    }
    if (t.closest("[data-plus]")) {
      picker!.click();
      return;
    }
    const tab = t.closest<HTMLElement>("[data-tab]");
    if (tab) activate(byId(Number(tab.dataset.tab)));
  });
  strip.addEventListener("auxclick", (e) => {
    if (e.button !== 1) return;
    const tab = (e.target as HTMLElement).closest<HTMLElement>("[data-tab]");
    if (tab) closeTab(byId(Number(tab.dataset.tab)));
  });
  strip.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-tab]");
    if (el) openTabMenu(e.clientX, e.clientY, byId(Number(el.dataset.tab))!);
  });

  shell.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Tab" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        if (tabs.length < 2 || !active) return;
        const i = tabs.indexOf(active);
        activate(tabs[(i + (e.shiftKey ? tabs.length - 1 : 1)) % tabs.length]);
      }
    },
    true,
  );
}

function createTab(title: string): DocTab {
  const page = document.createElement("div");
  pagesEl!.appendChild(page);
  const tab: DocTab = { id: nextTabId++, engine: null as unknown as CadEngineApi, page, title, dirty: false };
  tab.engine = buildEngine(page, {
    onDirty: (d) => {
      tab.dirty = d;
      renderStrip();
    },
    onTitle: (n) => {
      tab.title = n;
      renderStrip();
    },
    saveAll: () => saveAll(),
    requestClose: () => closeTab(tab),
  });
  tabs.push(tab);
  renderStrip();
  return tab;
}

function openFile(file: File): void {
  ensureShell();
  if (/\.xml$/i.test(file.name)) {
    const host = active?.engine;
    if (host) {
      activate(active);
      void host.importLandXml(file);
    } else {
      const tab = createTab(file.name);
      activate(tab);
      void tab.engine.importLandXml(file);
    }
    return;
  }
  if (/\.pdf$/i.test(file.name)) {
    // Vector PDF → editable drawing (PDFIN). Converted locally, then opened
    // as a normal DXF drawing tab — nothing is uploaded anywhere.
    void importPdfAsDrawing(file);
    return;
  }
  const existing = tabs.find((t) => t.title.toLowerCase() === file.name.toLowerCase());
  if (existing) {
    activate(existing);
    return;
  }
  const tab = createTab(file.name);
  activate(tab);
  void tab.engine.load(file);
  // 2D file history (welcome-screen drafting zone): record every real drawing
  // that is opened — picker, drag & drop and the welcome-screen zone all land here.
  void recordRecentDrawing({ name: file.name, format: recentFormatOf(file.name), size: file.size, blob: file });
}

/* ── PDFIN — Convert PDF to Drawing (vector PDF → editable drawing, local) ── */

function cadToast(kind: string, message: string): void {
  window.dispatchEvent(new CustomEvent("obs-toast", { detail: { kind, message, timeout: 3600 } }));
}

function openPdfImportPicker(): void {
  ensureShell();
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".pdf,application/pdf";
  input.multiple = true;
  input.onchange = () => {
    for (const f of [...(input.files ?? [])]) void importPdfAsDrawing(f);
    input.value = "";
  };
  input.click();
}

/** Convert a vector PDF into an editable drawing — parsed locally, the PDF is not uploaded. */
async function importPdfAsDrawing(file: File, page = 1): Promise<void> {
  cadToast("info", `PDF import: parsing ${file.name} locally — the PDF is not uploaded to the cloud.`);
  try {
    // Size + %PDF- signature BEFORE the whole file is buffered (issue #90);
    // the underlay loader guards again, but PDFIN converts here.
    assertFileAllowed("pdf", file.name, file.size, await readHead(file, 32));
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { pdfToDxfDocument } = await import("../modules/drawings/pdf-vector");
    const res = await pdfToDxfDocument(bytes, { page });
    if (!res.doc.entities.length) {
      cadToast("error", "PDF import: no vector content found on that page — scanned/raster PDFs cannot be converted (vector PDFs only).");
      return;
    }
    const { writeDxf } = await import("../modules/drawings/dxf-writer");
    const text = writeDxf(res.doc);
    const base = file.name.replace(/\.pdf$/i, "");
    openFile(new File([text], `${base}.pdf.dxf`, { type: "application/dxf" }));
    const strokes = res.counts.polylines - res.counts.fills;
    const skipped = res.counts.imagesSkipped ? `; ${res.counts.imagesSkipped} raster image(s) skipped` : "";
    cadToast(
      "success",
      `PDF → drawing: ${res.counts.lines} line(s), ${strokes} polyline(s), ${res.counts.fills} filled boundar(ies), ${res.counts.texts} text(s)${skipped}. True size, 1 pt = 0.3528 mm. Save with QSAVE (DXF) or DWGSAVE (DWG).`,
    );
  } catch (err) {
    cadToast("error", `PDF import failed: ${(err as Error).message}`);
  }
}

function openBlank(): void {
  activate(createTab(`Drawing${nextTabId}`));
}

const CAD_CSS = `
    .obs-cad-viewer button,.obs-cad-viewer select,.obs-cad-viewer input{font:inherit;color:inherit;background:#1b212c;border:1px solid #2f3846;border-radius:5px;padding:4px 8px}
    .obs-cad-viewer button{cursor:pointer}.obs-cad-viewer button:hover{background:#263041}
    .obs-cad-viewer button.on{background:#0284c7;border-color:#38bdf8;color:#ffffff}
    .obs-cad-viewer .bar{display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:5px 8px;background:#151a23;border-bottom:1px solid #2a3140}
    .obs-cad-viewer .sep{width:1px;height:20px;background:#2f3846;margin:0 4px}
    .obs-cad-viewer .side{width:270px;display:flex;flex-direction:column;background:#151a23;border-inline-start:1px solid #2a3140;min-height:0}
    .obs-cad-viewer .side h4{margin:0;padding:6px 8px;background:#1b212c;font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#9aa4b2;display:flex;align-items:center;justify-content:space-between}
    .obs-cad-viewer .lyr{display:flex;align-items:center;gap:6px;padding:2px 8px}
    .obs-cad-viewer .lyr:hover{background:#1b212c}
    .obs-cad-viewer .sw{width:12px;height:12px;border-radius:2px;border:1px solid #556}
    .obs-cad-viewer .sc{overflow:auto;min-height:0}
    .obs-cad-viewer table{width:100%;border-collapse:collapse}.obs-cad-viewer td{padding:3px 8px;border-bottom:1px solid #222a37}
    .obs-cad-viewer td:first-child{color:#9aa4b2}

    /* Ribbon-style toolbar: icon over label, grouped, caption underneath (same look as the main app ribbon).
       The strip lives in the SHELL chrome (shared across drawing tabs, drawing workspace MDI style), so every
       ribbon rule is scoped to both the viewer page and the shell. */
    .obs-cad-viewer,.obs-cad-shell{--cadrb-w:56px;--cadrb-h:36px;--cadrb-gap:2px;--cadrb-icon:16px;--cadrb-label:9px}
    .obs-cad-viewer .cadrb-strip,.obs-cad-shell .cadrb-strip{display:flex;align-items:stretch;flex:none;height:104px;padding:7px 8px;overflow-x:auto;overflow-y:hidden;background:linear-gradient(180deg,var(--bg-surface,#12141b) 0%,var(--bg-base,#0b0d12) 100%);border-bottom:1px solid var(--border-default,#2a2e3a);user-select:none;scrollbar-width:thin}
    .obs-cad-viewer .cadrb-host,.obs-cad-shell .cadrb-host{display:flex;align-items:stretch;flex:none}
    .obs-cad-viewer .cadrb-host--end,.obs-cad-shell .cadrb-host--end{flex:1 0 auto}
    .obs-cad-viewer .cadrg,.obs-cad-shell .cadrg{display:flex;flex-direction:column;align-items:center;padding:0 4px;border-inline-end:1px solid var(--border-subtle,#1e2029);min-width:0;flex:none;height:100%}
    .obs-cad-viewer .cadrg--end,.obs-cad-shell .cadrg--end{margin-inline-start:auto;border-inline-end:none}
    .obs-cad-viewer .cadrg__body,.obs-cad-shell .cadrg__body{flex:1;display:grid;grid-auto-flow:column;grid-template-rows:repeat(2,var(--cadrb-h));grid-auto-columns:var(--cadrb-w);gap:var(--cadrb-gap);align-content:center;justify-content:center;min-width:0}
    .obs-cad-viewer .cadrg__body--fields,.obs-cad-shell .cadrg__body--fields{grid-auto-columns:auto;column-gap:6px}
    .obs-cad-viewer .cadrb.cadrb--wide,.obs-cad-shell .cadrb.cadrb--wide{width:auto;min-width:var(--cadrb-w);padding-inline:6px}
    .obs-cad-viewer .cadrg__label,.obs-cad-shell .cadrg__label{text-align:center;font:500 9px var(--font-sans,system-ui);letter-spacing:.5px;text-transform:uppercase;color:var(--text-tertiary,#6b7280);padding-top:3px;white-space:nowrap;opacity:.65;flex:none}
    .obs-cad-viewer .cadrb,.obs-cad-shell .cadrb{width:var(--cadrb-w);height:var(--cadrb-h);padding:3px 2px 2px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;background:transparent;border:1px solid transparent;border-radius:4px;cursor:pointer;color:var(--text-secondary,#a0a6b5);font-family:var(--font-sans,system-ui);position:relative;overflow:visible;flex:none;transition:background .14s,color .14s,border-color .14s}
    .obs-cad-viewer .cadrb:hover,.obs-cad-shell .cadrb:hover{background:var(--bg-hover,#232633);color:var(--text-primary,#e8eaf0);border-color:var(--border-subtle,#1e2029)}
    .obs-cad-viewer .cadrb:active,.obs-cad-shell .cadrb:active{background:var(--bg-active,#2a2e3d);transform:scale(.96)}
    .obs-cad-viewer .cadrb.on,.obs-cad-shell .cadrb.on{background:var(--accent-dim,rgba(56,189,248,.14));color:var(--accent,#38bdf8);border-color:var(--accent,#38bdf8);box-shadow:inset 0 0 6px rgba(56,189,248,.10)}
    .obs-cad-viewer .cadrb--danger,.obs-cad-shell .cadrb--danger{color:#fca5a5}
    .obs-cad-viewer .cadrb--danger:hover,.obs-cad-shell .cadrb--danger:hover{background:rgba(239,68,68,.15);border-color:#ef4444;color:#fecaca}
    .obs-cad-viewer .cadrb--flip .cadrb__icon,.obs-cad-shell .cadrb--flip .cadrb__icon{transform:scaleX(-1)}
    /* RTL (#141): directional history icons mirror. Redo reuses the undo SVG
       via .cadrb--flip in LTR; under dir=rtl the pair swaps — undo points
       right, redo points left (unflipped). Same for the Quick Access undo/redo. */
    html[dir="rtl"] .obs-cad-viewer .cadrb[data-a="undo"] .cadrb__icon,html[dir="rtl"] .obs-cad-shell .cadrb[data-a="undo"] .cadrb__icon{transform:scaleX(-1)}
    html[dir="rtl"] .obs-cad-viewer .cadrb[data-a="redo"] .cadrb__icon,html[dir="rtl"] .obs-cad-shell .cadrb[data-a="redo"] .cadrb__icon{transform:none}
    html[dir="rtl"] .obs-cad-shell .cad-qat [data-qat="undo"] svg{transform:scaleX(-1)}
    html[dir="rtl"] .obs-cad-shell .cad-qat [data-qat="redo"] .qat-flip{transform:none}
    .obs-cad-viewer .cadrb__icon,.obs-cad-shell .cadrb__icon{display:flex;align-items:center;justify-content:center;width:var(--cadrb-icon);height:var(--cadrb-icon);color:inherit;pointer-events:none;flex:none}
    .obs-cad-viewer .cadrb__icon svg,.obs-cad-shell .cadrb__icon svg{display:block;width:var(--cadrb-icon);height:var(--cadrb-icon);stroke:currentColor;fill:none;stroke-width:1.9}
    .obs-cad-viewer .cadrb__icon svg [fill="currentColor"],.obs-cad-shell .cadrb__icon svg [fill="currentColor"]{fill:currentColor;stroke:none}
    .obs-cad-viewer .cadrb__label,.obs-cad-shell .cadrb__label{display:block;font-size:var(--cadrb-label);line-height:1;font-weight:500;color:inherit;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center;padding:0 1px;opacity:.85}
    .obs-cad-viewer .cadrb.on .cadrb__label,.obs-cad-viewer .cadrb:hover .cadrb__label,.obs-cad-shell .cadrb.on .cadrb__label,.obs-cad-shell .cadrb:hover .cadrb__label{opacity:1}
    .obs-cad-viewer .cadrb-field,.obs-cad-shell .cadrb-field{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;height:var(--cadrb-h);padding:0 3px;font:500 9px var(--font-sans,system-ui);color:var(--text-tertiary,#6b7280);text-transform:uppercase;letter-spacing:.5px}
    .obs-cad-viewer .cadrb-field select,.obs-cad-shell .cadrb-field select{background:var(--bg-inset,#0e1017);border:1px solid var(--border-default,#2a2e3a);color:var(--text-primary,#e8eaf0);font:500 10px var(--font-mono,monospace);padding:3px 4px;border-radius:3px;min-width:70px;outline:none;cursor:pointer;text-transform:none;letter-spacing:0}

    /* drawing workspace shell chrome: application menu (red A) + ribbon tabs + Quick Access toolbar,
       then the ribbon strip, then the drawing file tabs — exactly the drawing workspace stacking order. */
    .obs-cad-shell .cad-chrome{flex:none;display:flex;flex-direction:column;min-height:0}
    .obs-cad-shell .cad-ribbon-tabs{display:flex;align-items:stretch;height:32px;padding:0 8px;background:#0b0d12;border-bottom:1px solid #2a3140;user-select:none;flex:none}
    .obs-cad-shell .cad-appmenu{width:32px;min-width:32px;margin:3px 8px 3px 0;padding:0;display:flex;align-items:center;justify-content:center;border-radius:5px;background:linear-gradient(180deg,#e05252,#b91c1c);border:1px solid #7f1d1d;color:#fff;font:700 15px/1 var(--font-sans,system-ui);cursor:pointer}
    .obs-cad-shell .cad-appmenu:hover{background:linear-gradient(180deg,#ef6a6a,#c52222)}
    .obs-cad-shell .cad-ribtab{padding:0 14px;background:transparent;border:none;border-bottom:2px solid transparent;border-radius:0;color:#c6cfda;font:500 12px var(--font-sans,system-ui);cursor:pointer}
    .obs-cad-shell .cad-ribtab:hover{color:#e8eaf0;background:#1b212c}
    .obs-cad-shell.cad-ribbon--min .cadrb-strip{display:none}
    .obs-cad-shell.cad-ribbon--min .cad-ribtab.on{border-bottom-color:transparent}
    .obs-cad-viewer.obs-cad-fs:not(.obs-cad-fs--peek) .side,
    .obs-cad-viewer.obs-cad-fs:not(.obs-cad-fs--peek) .obs-cad-cmd-container,
    .obs-cad-viewer.obs-cad-fs:not(.obs-cad-fs--peek) [data-r=status],
    .obs-cad-viewer.obs-cad-fs:not(.obs-cad-fs--peek) [data-r=tabs]{display:none!important}
    .obs-cad-fs-chip{position:absolute;top:8px;right:10px;z-index:30;padding:4px 10px;background:rgba(21,26,35,.82);color:#cbd5e1;border:1px solid #334155;border-radius:5px;font:11px system-ui,sans-serif;cursor:pointer;opacity:.35;transition:opacity .15s}
    .obs-cad-fs-chip:hover{opacity:1}
    .obs-cad-shell .cad-ribtab.on{color:#f8fafc;background:#151a23;border-bottom-color:#38bdf8}
    .obs-cad-shell .cad-qat{margin-inline-start:auto;display:flex;align-items:center;gap:1px}
    .obs-cad-shell .cad-qat button{width:26px;height:26px;padding:0;display:flex;align-items:center;justify-content:center;background:transparent;border:1px solid transparent;border-radius:4px;color:#c6cfda;cursor:pointer}
    .obs-cad-shell .cad-qat button:hover{background:#1b212c;color:#e8eaf0;border-color:#2a3140}
    .obs-cad-shell .cad-qat button svg{width:14px;height:14px;stroke:currentColor;fill:none;stroke-width:1.9}
    .obs-cad-shell .cad-qat .qat-flip{display:flex;transform:scaleX(-1)}
    .obs-cad-shell .cadmenu__sep{height:1px;margin:4px 6px;background:#2a3140}
    /* Per-engine ribbon content: only the active drawing's panels are mounted/visible */
    .obs-cad-shell .cadrb-enginewrap{display:none;flex:1;min-width:0;align-items:stretch}
    .obs-cad-shell .cadrb-enginewrap.on{display:flex}
    /* Ribbon tabs filter the panels of the active drawing (drawing workspace tab → panels) */
    .obs-cad-shell .cadrb-strip .cadrg{display:none}
    .obs-cad-shell .cadrb-strip[data-ribbon-tab="home"] .cadrg[data-cadtab="home"],
    .obs-cad-shell .cadrb-strip[data-ribbon-tab="tools"] .cadrg[data-cadtab="tools"],
    .obs-cad-shell .cadrb-strip[data-ribbon-tab="insert"] .cadrg[data-cadtab="insert"],
    .obs-cad-shell .cadrb-strip[data-ribbon-tab="annotate"] .cadrg[data-cadtab="annotate"],
    .obs-cad-shell .cadrb-strip[data-ribbon-tab="parametric"] .cadrg[data-cadtab="parametric"],
    .obs-cad-shell .cadrb-strip[data-ribbon-tab="view"] .cadrg[data-cadtab="view"],
    .obs-cad-shell .cadrb-strip[data-ribbon-tab="manage"] .cadrg[data-cadtab="manage"],
    .obs-cad-shell .cadrb-strip[data-ribbon-tab="output"] .cadrg[data-cadtab="output"],
    .obs-cad-shell .cadrb-strip[data-ribbon-tab="express"] .cadrg[data-cadtab="express"],
    .obs-cad-shell .cadrb-strip[data-ribbon-tab="collaborate"] .cadrg[data-cadtab="collaborate"]{display:flex}
    /* drawing workspace In-Canvas ViewCube */
    .obs-cad-viewcube {
      position: absolute; top: 16px; right: 28px; width: 68px; height: 68px;
      user-select: none; z-index: 10; pointer-events: auto;
    }
    .obs-cad-viewcube .vc-box {
      width: 100%; height: 100%; background: rgba(30, 41, 59, 0.75); border: 1px solid rgba(148, 163, 184, 0.4);
      border-radius: 6px; display: flex; flex-direction: column; align-items: center; justify-content: center;
      cursor: pointer; transition: all 0.15s ease; backdrop-filter: blur(4px); box-shadow: 0 4px 12px rgba(0,0,0,0.3);
    }
    .obs-cad-viewcube .vc-box:hover {
      background: rgba(30, 41, 59, 0.95); border-color: #38bdf8;
    }
    .obs-cad-viewcube .vc-label {
      font-weight: 700; font-size: 11px; color: #f8fafc; letter-spacing: 0.05em;
    }
    .obs-cad-viewcube .vc-compass {
      font-size: 9px; color: #94a3b8; margin-top: 1px;
    }
    .obs-cad-viewcube .vc-controls {
      display: flex; gap: 4px; margin-top: 2px;
    }
    .obs-cad-viewcube .vc-btn {
      background: rgba(15, 23, 42, 0.6); border: none; color: #cbd5e1; font-size: 10px;
      border-radius: 3px; padding: 1px 4px; cursor: pointer;
    }
    .obs-cad-viewcube .vc-btn:hover { background: #0284c7; color: white; }

    /* drawing workspace Navigation Bar */
    .obs-cad-navbar {
      position: absolute; right: 28px; top: 96px; z-index: 10;
      background: rgba(30, 41, 59, 0.75); border: 1px solid rgba(148, 163, 184, 0.3);
      border-radius: 6px; display: flex; flex-direction: column; padding: 3px; gap: 3px;
      backdrop-filter: blur(4px); box-shadow: 0 4px 12px rgba(0,0,0,0.3);
    }
    .obs-cad-navbar button {
      width: 26px; height: 26px; padding: 0; display: flex; align-items: center; justify-content: center;
      background: transparent; border: none; border-radius: 4px; color: #cbd5e1; font-size: 13px;
    }
    .obs-cad-navbar button:hover {
      background: rgba(56, 189, 248, 0.2); color: #38bdf8;
    }

    /* drawing workspace Command Line Container */
    .obs-cad-cmd-container {
      position: relative; background: #12151c; border-top: 1px solid #2a3140;
      display: flex; flex-direction: column; font-family: Consolas, "Liberation Mono", Menlo, Courier, monospace;
    }
    .obs-cad-cmd-history {
      padding: 3px 10px; max-height: 48px; overflow-y: auto; font-size: 11px;
      color: #94a3b8; background: #0c0e13; border-bottom: 1px solid #1c222c;
    }
    .obs-cad-cmd-history div { line-height: 1.4; white-space: pre-wrap; }
    .obs-cad-cmd-history .cmd-echo { color: #38bdf8; }
    .obs-cad-cmd-input-row {
      display: flex; align-items: center; gap: 8px; padding: 4px 8px;
    }
    .obs-cad-cmd-auto-popup {
      position: absolute; bottom: 100%; left: 80px; width: 340px; max-height: 220px;
      background: #1e293b; border: 1px solid #38bdf8; border-radius: 6px; overflow-y: auto;
      display: none; flex-direction: column; z-index: 100; box-shadow: 0 8px 24px rgba(0,0,0,0.5);
    }
    .obs-cmd-auto-item {
      padding: 6px 10px; font-size: 11px; color: #f8fafc; cursor: pointer;
      display: flex; justify-content: space-between; border-bottom: 1px solid #334155;
    }
    .obs-cmd-auto-item:hover, .obs-cmd-auto-item.active {
      background: #0284c7; color: white;
    }

    /* Drawing status-tray toggles */
    .obs-status-btn {
      padding: 2px 6px; border-radius: 3px; font-size: 11px; font-weight: 600;
      background: transparent; border: 1px solid transparent; color: #94a3b8; cursor: pointer;
    }
    .obs-status-btn:hover { background: #1e293b; color: #f8fafc; }
    .obs-status-btn.active { background: #0284c7; color: #ffffff; border-color: #38bdf8; }

    /* MDI file tabs */
    .obs-cad-shell .cadtab{display:flex;align-items:center;gap:6px;padding:6px 8px 7px;background:#151a23;border:1px solid #2a3140;border-bottom:none;border-radius:6px 6px 0 0;color:#c6cfda;font:500 11px var(--font-sans,system-ui);cursor:pointer;white-space:nowrap;max-width:220px;flex:none}
    .obs-cad-shell .cadtab:hover{color:#e8eaf0;background:#1b212c}
    .obs-cad-shell .cadtab.on{background:#212830;color:#f8fafc;border-color:#38bdf8;box-shadow:inset 0 2px 0 #38bdf8}
    .obs-cad-shell .cadtab__name{overflow:hidden;text-overflow:ellipsis}
    .obs-cad-shell .cadtab__dirty{color:#38bdf8;font-size:9px;line-height:1}
    .obs-cad-shell .cadtab__x{border-radius:3px;padding:0 3px;font-size:13px;line-height:1;color:#64748b}
    .obs-cad-shell .cadtab__x:hover{background:#ef4444;color:#fff}
    .obs-cad-shell .cadtab--plus{padding:6px 10px;font-size:14px}
    .obs-cad-shell .cadmenu{background:#1e293b;border:1px solid #38bdf8;border-radius:6px;padding:4px;box-shadow:0 8px 24px rgba(0,0,0,.5);min-width:150px}
    .obs-cad-shell .cadmenu button{display:block;width:100%;text-align:start;background:transparent;border:none;color:#f8fafc;padding:6px 10px;border-radius:4px;cursor:pointer;font-size:12px}
    .obs-cad-shell .cadmenu button:hover{background:#0284c7}
  `;

function buildEngine(page: HTMLDivElement, hooks: EngineHooks): CadEngineApi {
  const root = page;
  root.className = "obs-cad-viewer";
  root.setAttribute("data-obs-own-wheel", "");
  root.style.cssText =
    "display:none;flex-direction:column;min-height:0;flex:1;background:#151a23;color:#e5e7eb;font:12px/1.35 system-ui,sans-serif";

  root.innerHTML = `
  <!-- Main CAD Viewport & Sidebars -->
  <div style="display:flex;flex:1;min-height:0">
    <div style="flex:1;position:relative;min-width:0" data-r="stage">
      <canvas data-r="cv" style="position:absolute;inset:0;width:100%;height:100%;touch-action:none;outline:none" tabindex="0"></canvas>

      <!-- In-Canvas ViewCube -->
      <div class="obs-cad-viewcube">
        <div class="vc-box" data-r="vc-home" title="ViewCube — Home (the view the drawing opened on)">
          <div class="vc-compass">N</div>
          <div class="vc-label">TOP</div>
          <div class="vc-controls">
            <button class="vc-btn" data-r="vc-rot-ccw" title="Rotate 90° CCW">↺</button>
            <button class="vc-btn" data-r="vc-home-btn" title="Home — the view the drawing opened on">⌂</button>
            <button class="vc-btn" data-r="vc-rot-cw" title="Rotate 90° CW">↻</button>
          </div>
        </div>
      </div>

      <!-- In-Canvas drawing workspace Navigation Bar -->
      <div class="obs-cad-navbar">
        <button data-r="nav-pan" title="Pan (P)">✋</button>
        <button data-r="nav-ext" title="Zoom Extents (Z E)">⛶</button>
        <button data-r="nav-win" title="Zoom Window (Z W)">🔍</button>
        <button data-r="nav-prev" title="Zoom Previous (Backspace)">↩</button>
        <button data-r="nav-full" title="Full Screen (Ctrl+0)">⛶</button>
      </div>

      <div data-r="empty" style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;color:#9aa4b2;pointer-events:none">
        <div style="font-size:18px;font-weight:600;color:#cbd5e1">Drawing Engine Ready — Drop a DWG, DXF or vector PDF file here</div>
        <div style="font-size:12px;color:#64748b">or click Open from the Quick Access toolbar</div>
      </div>

      <div data-r="busy" style="display:none;position:absolute;left:50%;top:14px;transform:translateX(-50%);background:#1b212c;padding:6px 14px;border-radius:6px;border:1px solid #334155;font-weight:500;box-shadow:0 4px 12px rgba(0,0,0,0.3)"></div>
    </div>

    <!-- drawing workspace Side Panels -->
    <div class="side">
      <h4>
        <span>Layers</span>
        <button data-r="open-layer-mgr" style="padding:1px 6px;font-size:10px;text-transform:none">Manager (LA)</button>
      </h4>
      <div style="padding:6px 8px 0"><input data-r="lf" placeholder="Filter layers…" style="width:100%;box-sizing:border-box"></div>
      <div style="display:flex;gap:4px;padding:6px 8px">
        <button data-r="lon">All on</button>
        <button data-r="loff">All off</button>
        <button data-r="liso" title="Isolate the selected object's layer">Isolate</button>
      </div>
      <div class="sc" data-r="layers" style="flex:1"></div>
      <h4>Properties</h4><div class="sc" data-r="props" style="max-height:34%;padding-bottom:4px"></div>
      <h4>Measurements &amp; History</h4><div class="sc" data-r="meas" style="max-height:24%;padding:4px 8px"></div>
      <h4 data-r="img-head" style="display:none">
        <span>Images</span>
        <span style="display:flex;gap:4px">
          <button data-r="img-attach" style="padding:1px 6px;font-size:10px;text-transform:none" title="Supply a raster image file this drawing references (IMAGEATTACH)">Attach…</button>
          <button data-r="img-folder" style="padding:1px 6px;font-size:10px;text-transform:none" title="Supply a folder of raster images at once (IMAGEFOLDER)">Folder…</button>
        </span>
      </h4>
      <div class="sc" data-r="images" style="display:none;flex:none;max-height:30%;padding:2px 0"></div>
    </div>
  </div>

  <!-- drawing workspace Command Window (Scrollable History + Autocomplete) -->
  <div class="obs-cad-cmd-container">
    <div class="obs-cad-cmd-history" data-r="cmdhist">
      <div>Command: Drawing engine initialized. Type a command or alias (L, C, REC, Z, DI, LA...)</div>
    </div>
    <div class="obs-cad-cmd-input-row">
      <span style="color:#38bdf8;font-weight:700;font-size:12px">Command:</span>
      <input data-r="cmd" placeholder="Type a command or press Enter to repeat" style="flex:1;min-width:0;padding:5px 8px;background:#0c0e13;border:1px solid #2a3140;border-radius:4px;color:#f8fafc;font:12px Consolas,monospace" autocomplete="off" spellcheck="false" />
      <button data-r="cmdrun" style="padding:4px 12px;background:#0284c7;border-color:#38bdf8;font-weight:500">Run</button>
    </div>
    <div class="obs-cad-cmd-auto-popup" data-r="cmdauto"></div>
  </div>

  <!-- drawing workspace Layout Tabs (Model, Layout1, Layout2...) -->
  <div data-r="tabs" style="display:none;gap:2px;padding:3px 8px 0;background:#151a23;border-top:1px solid #2a3140"></div>

  <!-- BEDIT session banner (A9): shown while a block definition is being edited in place -->
  <div data-r="bedit" style="display:none;align-items:center;gap:10px;padding:4px 10px;background:#7c2d12;border-top:1px solid #ea580c;color:#ffedd5;font-size:12px;font-weight:600">
    <span data-r="bedit-text"></span>
    <button data-r="bedit-save" style="padding:2px 10px;background:#ea580c;border-color:#fdba74;color:#fff;font-weight:600">Save (BCLOSE)</button>
    <button data-r="bedit-discard" style="padding:2px 10px;background:transparent;border-color:#fdba74;color:#ffedd5">Discard</button>
  </div>

  <!-- Drawing status-bar tray -->
  <div data-r="status" style="display:flex;align-items:center;gap:12px;padding:3px 10px;background:#0f1218;border-top:1px solid #2a3140;color:#9aa4b2;font-size:11px;font-variant-numeric:tabular-nums"></div>
  `;

  const $ = <T extends HTMLElement>(k: string) => root!.querySelector(`[data-r="${k}"]`) as T;
  // Ribbon panels are built per drawing but MOUNTED in the shell chrome above the
  // drawing tabs (drawing workspace MDI style) — only the active drawing's panels show.
  const tools = document.createElement("div"),
    tools2 = document.createElement("div");
  tools.className = "cadrb-host";
  tools.dataset.r = "tools";
  tools2.className = "cadrb-host cadrb-host--end";
  tools2.dataset.r = "tools2";
  const ribbonWrap = document.createElement("div");
  ribbonWrap.append(tools, tools2);
  const cv = $<HTMLCanvasElement>("cv"),
    g = cv.getContext("2d")!;
  const tabsEl = $("tabs"),
    layersEl = $("layers"),
    propsEl = $("props"),
    measEl = $("meas"),
    imagesEl = $("images"),
    imagesHeadEl = $("img-head"),
    statusEl = $("status"),
    emptyEl = $("empty"),
    busyEl = $("busy"),
    cmdHistEl = $("cmdhist"),
    cmdAutoEl = $("cmdauto"),
    beditEl = $("bedit"),
    beditTextEl = $("bedit-text");
  $("bedit-save").addEventListener("click", () => closeBlockEdit(false));
  $("bedit-discard").addEventListener("click", () => closeBlockEdit(true));

  let doc: DxfDocument | null = null,
    name = "";
  /**
   * A20: publish the live document for the BIM-side panels (batch
   * plotter, sheets panel). The model list is read through an accessor:
   * the viewer's modelEnts is rebound on undo/erase, so a snapshot
   * would go stale (doc.entities has the same problem — see saveDxf).
   * Called when a document is opened/created and when this tab becomes
   * active. The entry is the last-opened drawing and deliberately
   * survives the viewer closing (the panels sit below the viewer shell
   * and are used with it closed — see cad-current-doc).
   */
  function publishCadDoc(): void {
    setCurrentCadDoc(doc ? { doc, name, getModel: () => modelEnts } : null);
  }
  /* ── Dimension system state (DIMSTYLE + associativity) ── */
  let dimStyleList: DIM.DimStyle[] = DIM.defaultDimStyles();
  let currentDimStyleName = "ISO-25";
  const dimRecords = new Map<string, DIM.DimRecord>();
  let dimSeq = 0;
  /** Last placed linear/aligned record — the chain root for DIMCONTINUE/DIMBASELINE. */
  let lastLinearRecord: DIM.DimRecord | null = null;
  /** Last placed baseline record — successive DIMBASELINE placements stagger outward from it. */
  let lastBaselineRecord: DIM.DimRecord | null = null;
  const currentDimStyle = (): DIM.DimStyle =>
    dimStyleList.find((s) => s.name === currentDimStyleName) ?? dimStyleList[0];
  /** Text shown on a dimension record, mirroring the DIM* tool maths. */
  function dimTextFor(rec: DIM.DimRecord, style: DIM.DimStyle): string {
    if (rec.mode === "angular") return DIM.formatAngleMeasurement(DIM.measureRecord(rec), style);
    const prefix = DIM.dimPrefix(rec.mode);
    // R / Ø attach directly to the number; the word prefix needs its space.
    const head = prefix === "ARC" ? "ARC " : prefix;
    // DIMALT rides in the same text as the primary reading so the pair cannot
    // drift apart; angular dimensions and centre marks carry no alternate.
    const alt = (primary: number): string => {
      const text = rec.mode === "center" ? undefined : DIM.formatAlternate(primary, style);
      return text ? " " + text : "";
    };
    if (!doc) { const raw = DIM.measureRecord(rec); return head + DIM.formatMeasurement(raw, style) + alt(raw); }
    const measured = DIM.measureRecord(rec);
    const value = M.convertLength(measured * scaleCal, doc.units, du);
    const label = DIM.formatMeasurement(value, style);
    const unit = M.unitLabel(doc.units, du);
    // A style suffix is the user's explicit unit statement — don't double it.
    return head + (unit === "units" || style.suffix ? label : label + " " + unit) + alt(value);
  }
  /** The label exactly as the drawing prints it, flattened for the panel and the command line. */
  function dimReportLabel(rec: DIM.DimRecord, style: DIM.DimStyle): string {
    const label = dimLabelFor(rec, style);
    if (typeof label === "string") return label;
    return label.kind === "deviation" ? `${label.nominal} ${label.upper}/${label.lower}` : `${label.upper} / ${label.lower}`;
  }
  /** Display tolerances separately from the raw measurement history. */
  function dimLabelFor(rec: DIM.DimRecord, style: DIM.DimStyle): DIM.DimLabel {
    const nominal = dimTextFor(rec, style);
    if (!style.tolerance || style.tolerance.mode === "none" || rec.mode === "center") return nominal;
    const measured = DIM.measureRecord(rec);
    if (rec.mode === "angular") return DIM.toleranceLabel(nominal, measured, style, "", "°", true);
    const prefix = DIM.dimPrefix(rec.mode);
    const head = prefix === "ARC" ? "ARC " : prefix;
    const unit = doc ? M.unitLabel(doc.units, du) : "units";
    const trailer = style.suffix || (unit === "units" ? "" : " " + unit);
    const value = doc ? M.convertLength(measured * scaleCal, doc.units, du) : measured;
    const label = DIM.toleranceLabel(nominal, value, style, head, trailer);
    // A limits pair stacks two readings, so each one carries its own alternate
    // value; deviation values stay in primary units (DIMALTF does not apply).
    return typeof label === "string" || label.kind !== "limits" ? label : DIM.alternateLimits(label, value, style);
  }
  /** Registers a record and returns its tagged entities (caller commits). */
  function commitDimRecord(rec: DIM.DimRecord): DxfEntity[] {
    const style = dimStyleOf(rec);
    const entities = DIM.buildDimEntities(rec, style, dimLabelFor(rec, style));
    if (entities.length) dimRecords.set(rec.id, rec);
    return entities;
  }
  /** Registers a newly placed dimension and returns its tagged entities. */
  function createDimEntities(args: {
    first: M.Pt; second: M.Pt; placement: M.Pt; mode: DIM.DimMode; axis?: "x" | "y";
  }): DxfEntity[] {
    const style = currentDimStyle();
    const rec: DIM.DimRecord = {
      id: `dim-${Date.now().toString(36)}-${++dimSeq}`,
      styleName: style.name,
      mode: args.mode,
      layer: currentLayer,
      p1: { ...args.first },
      p2: { ...args.second },
      placement: { ...args.placement },
      ...(args.axis ? { axis: args.axis } : {}),
    };
    return commitDimRecord(rec);
  }
  /**
   * Associativity: given the before/after entity pairs of a transform commit,
   * returns extra old/new pairs for dimensions whose defpoints rode along —
   * splice them into the same commit so one Undo restores everything.
   */
  function withAssociativeDims(before: DxfEntity[], after: DxfEntity[]): {
    before: DxfEntity[]; after: DxfEntity[];
  } {
    if (!dimRecords.size || !before.length) return { before, after };
    const movedSet = new Set<DxfEntity>([...before, ...after]);
    const tol = Math.max(1e-6, (bounds ? Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) : 100) * 1e-9);
    const changed = DIM.trackDimensionDefpoints([...dimRecords.values()], before, after, tol);
    if (!changed.length) return { before, after };
    const extBefore: DxfEntity[] = [];
    const extAfter: DxfEntity[] = [];
    for (const rec of changed) {
      const style = dimStyleOf(rec);
      const old = DIM.entitiesOfDim(ents, rec.id);
      if (!old.length || old.some((e) => movedSet.has(e))) continue; // moved manually this commit
      if (old.some((e) => isLayerLocked(e.layer))) continue; // locked-layer dims do not follow a move
      const fresh = DIM.buildDimEntities(rec, style, dimLabelFor(rec, style));
      if (!fresh.length) continue;
      dimRecords.set(rec.id, rec);
      extBefore.push(...old);
      extAfter.push(...fresh);
    }
    return { before: [...before, ...extBefore], after: [...after, ...extAfter] };
  }
  /** Loaded CTB/STB plot style table (PLOT › Load CTB/STB…), applied while plotting. */
  let plotStyle: { table: PlotStyleTable; fileName: string } | null = null;
  /** Embedded DWG preview of the loaded file (shown while reading + Info dialog). */
  let previewInfo: DwgPreviewImage | null = null;
  let ents: DxfEntity[] = [],
    idx: M.SpatialIndex | null = null,
    bounds: M.BBox | null = null;
  /** What the first open fits to: the drawing's main cluster. */
  let openFitBounds: M.BBox | null = null;
  /** The view the drawing opened on, kept so Home can return to it exactly. */
  let openedView: M.View | null = null;
  let view: M.View = { cx: 0, cy: 0, scale: 1, w: 800, h: 600 };
  const history: M.View[] = [];
  let tool: Tool = "select";
  // A8: the viewport the user double-clicked into on the current paper
  // layout (index into that layout's viewports), or null. Wheel and drag
  // inside it zoom/pan the viewport's model view instead of the sheet; a
  // locked viewport refuses both. Esc, a layout switch and a double-click
  // outside every viewport clear it.
  let activeViewport: number | null = null;
  // A8: a Window plot area picked on the canvas (two corners, sheet or model
  // units of the space being plotted) and the in-progress pick state.
  let plotWindow: Vp8.BBox | null = null;
  let plotWindowPick = false;
  let plotWindowPts: Array<{ x: number; y: number }> = [];
  // Pending primitive dimensions stay inside this engine instance; avoid cross-feature window globals.
  let box3dDimensions = { w: 1000, d: 1000, h: 1000 };
  let cylinder3dDimensions = { r: 500, h: 1000 };
  let bg = "drafting",
    cmode: ColorMode = "layer",
    lw = 1,
    du: M.DisplayUnit = "drawing";
  /** Coordinate-readout decimals (UNITS dialog precision, default 0.0000). */
  let coordDigits = 4;
  const hidden = new Set<string>();
  // Per-entity temporary visibility complements layer visibility for CAD context actions.
  const hiddenEntities = new Set<DxfEntity>();
  const visibilityHistory: Array<{ layers: Set<string>; entities: Set<DxfEntity> }> = [];

  // Drawing status toggles
  // `snapOn` is the OSNAP master only (F3 / OSNAP command / OSNAP status
  // button). Grid snap has its own master, `gridSnapOn` (F9 / SNAP /
  // SNAPMODE / SNAP status button) — the two used to be one flag, so F9
  // was a second OSNAP switch and no grid step existed at all.
  // Default OFF: the viewer shipped with no grid snap, so default-off
  // preserves every existing click/drag (and the auto step follows zoom,
  // which would otherwise move first clicks by hundreds of units on a
  // fitted large drawing). The user turns it on like in AutoCAD.
  let snapOn = true;
  let gridSnapOn = false;
  let userGridStep: number | null = null;
  let userSnapStep: number | null = null;
  const snapModes = new Set<M.SnapKind>(M.ALL_SNAPS);
  // One-shot snap overrides (A15, G14 in the CAD viewer): SE/SM/SC/SI/SN
  // restrict the NEXT snap pick to one kind, then clear. The armed kind
  // bypasses `snapModes` — that is the point of an override. State lives
  // in the pure module; the viewer owns the key buffer, the prompt and
  // the consume/clear sites.
  const cadSnapOverride = createCadSnapOverride();
  let cadOverrideKeyFirst: string | null = null;
  let cadOverrideKeyTimer: number | null = null;
  /** Tools that pick objects, not points — a snap override never applies to them. */
  const CAD_OBJECT_PICK_TOOLS: ReadonlySet<Tool> = new Set([
    "radius", "match", "erase", "hatch", "dimarc", "dimdia", "arpath", "dimcenter", "explode",
  ]);
  /** True while a CAD tool is awaiting a point (the override keys only fire then). */
  const isCadOverrideToolActive = (): boolean =>
    tool !== "select" && tool !== "box" && tool !== "pan" && tool !== "zoomwin" &&
    !pick && !mod && !CAD_OBJECT_PICK_TOOLS.has(tool);
  /** Show the armed override in the status-bar prompt, else the tool prompt (no log spam). */
  const refreshSnapOverridePrompt = (): void => {
    acadPromptText = cadSnapOverride.active
      ? `Snap override: ${cadSnapOverrideLabel(cadSnapOverride.active)} — next pick only · Esc cancels`
      : toolPrompt();
    try { updateStatus(cursor ?? undefined); } catch { /* */ }
  };
  const armCadSnapOverride = (kind: CadSnapOverrideKind): void => {
    cadSnapOverride.arm(kind);
    showAcadPrompt(`Snap override: ${cadSnapOverrideLabel(kind)} — next pick only · Esc cancels`);
  };
  const clearCadSnapOverride = (): void => {
    if (!cadSnapOverride.active) return;
    cadSnapOverride.clear();
    refreshSnapOverridePrompt();
  };
  const clearCadOverrideKeyBuffer = (): void => {
    cadOverrideKeyFirst = null;
    if (cadOverrideKeyTimer != null) { window.clearTimeout(cadOverrideKeyTimer); cadOverrideKeyTimer = null; }
  };
  let orthoOn = false;
  let polarOn = true; // on by default for accurate orthogonal chains
  let polarAngle = 90;
  let otrackOn = true; // object/reference line tracking for wall-like chains
  let refTrackSnap: M.Pt | null = null;

  let dynOn = true; // Dynamic Input HUD F12
  let lwtOn = true;
  /**
   * Raster images supplied for this drawing, keyed by the lower-cased base name
   * of the file the drawing points at. The pixels are never inside a DWG or
   * DXF, so an image can only be drawn once its own file is supplied
   * (IMAGEATTACH, or a drop of the image file onto the drawing).
   */
  const imageStore = new Map<string, { img: HTMLImageElement; url: string }>();
  /** Bytes kept in the store for this drawing, for the panel's honest budget line. */
  let suppliedBytes = 0;
  let ducsOn = true; // Dynamic UCS F6 (shared drafting aid, 2D-29)
  // 2D-30: annotation scale factor (CANNOSCALE). 1 = no scaling. TEXT /
  // MTEXT keep their nominal stored height and render at height × this
  // factor; dimension and leader arrowheads are baked at creation, so
  // their sizes are multiplied by it when built (dimStyleOf below, the
  // leader cases). Persisted per drawing through the session UI.
  let annoScale = 1;
  // UCS display toggle — ON by default so drawings open the way the native
  // CAD app shows them (the file's saved view rotation applied; for
  // DVIEW-twisted drawings that is what makes them upright). OFF shows raw
  // world coordinates. Persisted. (Command UCSVIEW; the UCS command itself
  // places a UCS origin and is untouched.)
  let ucsActive = true;
  /**
   * The drawing's own UCS, as stored in the file ($UCSNAME/$UCSORG/$UCSXDIR).
   * Native CAD keeps geometry in WCS and uses the UCS for the icon, the
   * crosshair and typed coordinates; here it drives the coordinate readout so
   * a point typed off the screen matches what the native app would show.
   */
  let docUcs: NonNullable<DxfDocument["ucs"]> | null = null;
  try {
    const ucsSaved = localStorage.getItem("obs.cad.ucs");
    if (ucsSaved != null) ucsActive = ucsSaved === "1";
  } catch { /* */ }
  const namedGroups = new Map<string, number[]>(); // GROUP name -> indices into ents (session scope)
  /** PICKSTYLE 1 (AutoCAD default): picking one member selects the whole group. */
  let groupPickOn = true;
  // Per-dimension style overrides (DIMOVERRIDE) — kept outside DimRecord so
  // record shapes stay stable; merged wherever a record's style is resolved.
  const dimOverrides = new Map<string, Partial<DIM.DimStyle>>();

  /**
   * 2D-30: a dimension style as built under the current annotation scale.
   * Only the arrowhead size is scaled here: the dimension's TEXT keeps its
   * nominal height because the paint path scales TEXT by annoScale, and
   * scaling it here too would double it. An arrowSize of 0 means "derive
   * from text height" — materialised at the same scaled size so the 0 case
   * scales too instead of silently staying at 1×.
   */
  function annoScaledStyle(style: DIM.DimStyle): DIM.DimStyle {
    if (annoScale === 1) return style;
    const arrow = (style.arrowSize > 0 ? style.arrowSize : style.textHeight * 2.5) * annoScale;
    return { ...style, arrowSize: arrow };
  }

  /** Set the annotation scale (CANNOSCALE / status-bar button). False when the factor is not usable. */
  function setAnnoScale(factor: number): boolean {
    if (!Ann.isValidAnnoScale(factor)) return false;
    annoScale = factor;
    updateStatus();
    draw();
    markDirty();
    logCmd(`CANNOSCALE: annotation scale ${Ann.formatAnnoScale(factor)} (factor ${factor}) — text, leaders and dimension arrowheads render at this scale.`);
    return true;
  }

  /** A record's effective style: its named style merged with DIMOVERRIDE. */
  function dimStyleOf(rec: DIM.DimRecord): DIM.DimStyle {
    const base = dimStyleList.find((st) => st.name === rec.styleName) ?? currentDimStyle();
    return annoScaledStyle({ ...base, ...(dimOverrides.get(rec.id) ?? {}) });
  }
  let drawingLimits: { minX: number; minY: number; maxX: number; maxY: number } | null = null;

  /** UCS display toggle: apply/remove the drawing's saved view rotation live. */
  function setUcs(on: boolean): void {
    ucsActive = on;
    try { localStorage.setItem("obs.cad.ucs", on ? "1" : "0"); } catch { /* */ }
    const savedTwist = doc?.savedView?.twist ?? 0;
    if (layoutI < 0 && (savedTwist || view.rot)) {
      const next: M.View = { ...view };
      // Same sign as savedViewToView: VIEWTWIST is the rotation of the view, so
      // the drawing turns the other way by that angle. Toggling UCS used to
      // reintroduce the old sign and turn the drawing twice again.
      if (on && savedTwist) next.rot = savedTwist;
      else delete next.rot;
      view = next;
    }
    tools.querySelector('[data-a=ucsview]')?.classList.toggle("on", ucsActive);
    updateStatus();
    draw();
    logCmd(on
      ? savedTwist ? `UCS display: ON — saved view rotation of ${savedTwist.toFixed(1)}° applied (as the native app shows this drawing)` : "UCS display: ON — this drawing has no saved view rotation"
      : savedTwist ? `UCS display: OFF — raw world coordinates shown; the ${savedTwist.toFixed(1)}° saved rotation is not applied` : "UCS display: OFF — raw world coordinates");
  }

  /** Report the drawing's own UCS (command UCS). */
  function ucsCmd(): void {
    if (!docUcs) { logCmd("UCS: world — this drawing stores no other coordinate system."); return; }
    const deg = (Math.atan2(docUcs.xAxis.y, docUcs.xAxis.x) * 180) / Math.PI;
    const nm = docUcs.name ? `"${docUcs.name}"` : "(unnamed)";
    const moved = Math.abs(docUcs.origin.x) > 1e-9 || Math.abs(docUcs.origin.y) > 1e-9;
    logCmd(`UCS: ${nm} — origin ${docUcs.origin.x}, ${docUcs.origin.y}${moved ? "" : " (at world 0,0)"}, X axis ${deg.toFixed(2)}° from world X. The status bar reads coordinates in this UCS; geometry stays in world coordinates, as the native app stores it.`);
  }

  /** The named views stored in the drawing file (VIEW table). */
  function fileNamedViews(): NonNullable<DxfDocument["namedViews"]> {
    return doc?.namedViews ?? [];
  }

  /** The base name of a referenced raster, lower-cased, as the image store keys it. */
  function imageKeyOf(file: string | undefined): string {
    if (!file) return "";
    return (file.split(/[\\/]/).pop() ?? "").trim().toLowerCase();
  }

  /**
   * Bring back the rasters this drawing was given last time. Never awaited by
   * the open path: a slow, blocked or full store leaves the drawing open and
   * the panel saying missing, which is exactly where it was before this
   * existed. What it must not do is stop a drawing from opening.
   */
  async function hydrateSuppliedImages(alsoKey?: string): Promise<void> {
    if (!doc) return;
    try {
      // The drawing's own name, and - when a file has just been merged into a
      // drawing that was opened blank - the merged file's name, because that is
      // the name the rasters were kept under when the user supplied them.
      const keys = [sessionKeyFor(name)];
      if (alsoKey && !keys.includes(alsoKey)) keys.push(alsoKey);
      const seen = new Set<string>();
      const rows: Awaited<ReturnType<typeof loadStoredImages>> = [];
      for (const k of keys) {
        for (const r of await loadStoredImages(k)) {
          if (seen.has(r.name)) continue;
          seen.add(r.name);
          rows.push(r);
        }
      }
      suppliedBytes = rows.reduce((n, r) => n + r.bytes, 0);
      if (!rows.length) { buildImages(); return; }
      let restored = 0;
      for (const r of rows) {
        const key = imageBaseName(r.name);
        if (!key || imageStore.has(key)) continue;
        const url = URL.createObjectURL(r.blob);
        const ok = await new Promise<boolean>((resolve) => {
          const img = new Image();
          img.onload = () => { imageStore.set(key, { img, url }); resolve(true); };
          img.onerror = () => { URL.revokeObjectURL(url); resolve(false); };
          img.src = url;
        });
        if (ok) restored++;
      }
      draw();
      buildImages();
      if (restored) logCmd(`IMAGESTORE: ${restored} supplied image${restored === 1 ? "" : "s"} restored with this drawing.`);
    } catch {
      buildImages();
    }
  }

  /** Drop one supplied raster, from the screen and from the store. */
  function forgetSupplied(file: string): void {
    const key = imageBaseName(file);
    const held = imageStore.get(key);
    if (held) { URL.revokeObjectURL(held.url); imageStore.delete(key); }
    void forgetStoredImage(sessionKeyFor(name), key).then(() => {
      void suppliedImageBytes(sessionKeyFor(name)).then((b) => { suppliedBytes = b; buildImages(); }).catch(() => buildImages());
    }).catch(() => {});
    draw();
    logCmd(`IMAGEATTACH: forgot the supplied file for ${file || "this reference"} — the drawing will ask for it again next time.`);
  }

  /** Every raster the drawing points at, with whether its pixels are available. */
  function drawingImages(): Array<{ file: string; supplied: boolean; unresolved: boolean }> {
    const out: Array<{ file: string; supplied: boolean; unresolved: boolean }> = [];
    for (const e of ents) {
      if (e.type !== "IMAGE") continue;
      const file = (e.file ?? "").trim();
      // A reference whose path did not resolve is still a reference. Skipping it
      // made IMAGELIST answer "this drawing references no raster images" while
      // an image was plainly on screen, which sends the user looking for a file
      // that is not the problem.
      if (!file) { out.push({ file: "", supplied: false, unresolved: true }); continue; }
      if (!out.some((q) => q.file.toLowerCase() === file.toLowerCase())) {
        out.push({ file, supplied: imageStore.has(imageKeyOf(file)), unresolved: false });
      }
    }
    return out;
  }

  /** Report the drawing's raster references (command IMAGELIST). */
  function listImages(): void {
    const list = drawingImages();
    if (!list.length) { logCmd("IMAGELIST: this drawing references no raster images."); return; }
    const named = list.filter((q) => !q.unresolved);
    const unresolved = list.length - named.length;
    const missing = named.filter((q) => !q.supplied).length;
    const parts = named.map((q) => `${q.file}${q.supplied ? " (supplied)" : " (missing)"}`);
    if (unresolved) parts.push(`${unresolved} with no resolved path (the drawing references an image but not which file)`);
    logCmd(
      `IMAGELIST: ${list.length} image reference${list.length === 1 ? "" : "s"} - ${parts.join(", ")}.` +
      (missing || unresolved ? " IMAGEATTACH supplies one file, IMAGEFOLDER supplies the folder it sits in." : ""),
    );
  }

  /**
   * Store one supplied raster and say whether the drawing points at it. A
   * raster is matched by its base name, which is how a CAD file references one
   * (the path in the file may be a Windows path from another machine).
   */
  function storeSuppliedImage(f: File): Promise<boolean> {
    const key = f.name.trim().toLowerCase();
    const url = URL.createObjectURL(f);
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const old = imageStore.get(key);
        if (old) URL.revokeObjectURL(old.url);
        imageStore.set(key, { img, url });
        // Keep the bytes, not the object URL: a URL dies with the page, which
        // is exactly why a supplied raster used to come back "missing" after a
        // reload. Fire and forget - a store that is slow or full must never
        // hold up the attach the user just asked for.
        void saveStoredImage(sessionKeyFor(name), key, f, Date.now()).then((r) => {
          if (!r.stored && r.reason === "too-large") {
            logCmd(`IMAGEATTACH: ${f.name} is larger than ${Math.round(MAX_DRAWING_BYTES / 1048576)} MB; it draws now but is not kept for the next time this drawing opens.`);
          } else if (r.evicted.length) {
            logCmd(`IMAGEATTACH: kept within the drawing's image budget by dropping ${r.evicted.join(", ")}.`);
          }
          buildImages();
        }).catch(() => { /* the raster is still bound for this session */ });
        resolve(true);
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(false); };
      img.src = url;
    });
  }

  /**
   * Why a raster did not load, in the words that let the user fix it. The
   * browser decodes PNG, JPEG, GIF, BMP and WebP; it does not decode TIFF or
   * HEIC, so those are named instead of counted as an anonymous failure — an
   * empty frame with no reason is the failure this message exists to prevent.
   */
  function undecodableReason(f: File): string {
    const ext = (f.name.split(".").pop() ?? "").toLowerCase();
    const kind = ext === "tif" || ext === "tiff" ? "TIFF"
      : ext === "heic" || ext === "heif" ? "HEIC"
        : ext === "psd" ? "Photoshop"
          : (ext ? ext.toUpperCase() : "unknown type");
    const convert = kind === "TIFF" || kind === "HEIC" || kind === "Photoshop"
      ? ` — this browser cannot decode ${kind}; save it as PNG or JPEG and attach that`
      : "";
    return `${f.name} (${kind}) could not be decoded${convert}`;
  }

  /**
   * Load every raster handed in and say what bound to what. The message names
   * the file and the reference in both halves: "1 raster loaded — 1 image
   * reference still missing" reads as success and failure at once, and leaves
   * the user to guess which file failed to bind.
   */
  async function loadSuppliedImages(files: File[], what: string): Promise<void> {
    const loaded: string[] = [], failed: string[] = [], notRaster: string[] = [];
    for (const f of files) {
      if (!/^image\//.test(f.type) && !/\.(png|jpe?g|gif|bmp|webp|tiff?)$/i.test(f.name)) { notRaster.push(f.name); continue; }
      if (await storeSuppliedImage(f)) loaded.push(f.name); else failed.push(undecodableReason(f));
    }
    const refs = drawingImages();
    const bound = loaded.filter((n) => refs.some((q) => imageKeyOf(q.file) === n.trim().toLowerCase()));
    const unmatched = loaded.filter((n) => !bound.includes(n));
    const missing = refs.filter((q) => !q.supplied).map((q) => q.file || "one with no resolved path");
    draw();
    buildImages();
    const parts: string[] = [];
    parts.push(bound.length
      ? `bound ${bound.join(", ")} to ${bound.length === 1 ? "its image reference" : `${bound.length} image references`}`
      : "no reference in this drawing matched the file supplied");
    if (unmatched.length) parts.push(`${unmatched.join(", ")} matches no reference here (IMAGELIST lists what the drawing wants)`);
    if (failed.length) parts.push(`could not be decoded: ${failed.join("; ")}`);
    if (notRaster.length) parts.push(`not a raster file: ${notRaster.join(", ")}`);
    parts.push(missing.length
      ? `${missing.length === 1 ? "the reference" : `${missing.length} references`} ${missing.join(", ")} still missing`
      : "every image reference in this drawing now draws");
    logCmd(`${what}: ${parts.join("; ")}.`);
  }

  /** IMAGEATTACH: supply one or more raster files the drawing references. */
  function imageAttachCmd(): void {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.multiple = true;
    input.onchange = () => {
      const files = [...(input.files ?? [])];
      if (files.length) void loadSuppliedImages(files, "IMAGEATTACH");
    };
    input.click();
  }

  /**
   * IMAGEFOLDER: supply a whole folder of rasters at once — the way a drawing
   * arrives with its images beside it, which is how the native app resolves them.
   */
  function imageFolderCmd(): void {
    const input = document.createElement("input");
    input.type = "file";
    (input as HTMLInputElement & { webkitdirectory: boolean }).webkitdirectory = true;
    input.multiple = true;
    input.onchange = () => {
      const files = [...(input.files ?? [])];
      if (files.length) void loadSuppliedImages(files, "IMAGEFOLDER");
    };
    input.click();
  }

  /** List the drawing's named views (commands VIEWS / VIEW with no name). */
  function listNamedViews(): void {
    const list = fileNamedViews();
    if (!list.length) { logCmd("VIEWS: this drawing stores no named views."); return; }
    logCmd(`VIEWS: ${list.length} named view${list.length === 1 ? "" : "s"} in the drawing — ${list.map((v) => v.name).join(", ")}. Run VIEW <name> to restore one.`);
  }

  /** Restore one of the drawing's own named views (VIEW <name>). */
  function restoreFileNamedView(nv: NonNullable<DxfDocument["namedViews"]>[number]): void {
    if (layoutI >= 0) { logCmd(`VIEW: "${nv.name}" is a model-space view — switch to the Model tab to restore it.`); return; }
    const restored = M.savedViewToView(
      { cx: nv.center.x, cy: nv.center.y, height: nv.height, ...(nv.twist ? { twist: nv.twist } : {}) },
      modelBounds, view.w, view.h, ucsActive,
    );
    if (!restored) { logCmd(`VIEW: "${nv.name}" could not be restored — its stored extent is not usable.`); return; }
    pushView();
    view = restored;
    draw();
    updateStatus();
    logCmd(`VIEW: restored the drawing's named view "${nv.name}".`);
  } // Lineweight display
  let showGrid = true;
  // 2D-2: the drafting aids are shared state (cad-drafting-aids.ts) — the
  // main-shell status bar toggles the same flags. A fresh engine starts
  // from the shared state (persisted shell toggles included); a saved
  // drawing session restored below still wins for this tab.
  snapOn = Aids.getDraftingAid("osnap");
  gridSnapOn = Aids.getDraftingAid("snap");
  orthoOn = Aids.getDraftingAid("ortho");
  polarOn = Aids.getDraftingAid("polar");
  otrackOn = Aids.getDraftingAid("otrack");
  dynOn = Aids.getDraftingAid("dyn");
  lwtOn = Aids.getDraftingAid("lwt");
  ducsOn = Aids.getDraftingAid("ducs");
  showGrid = Aids.getDraftingAid("grid");
  let cleanScreen = false;

  let currentLayer = "0";
  let offsetEntity = -1;
  let origin: M.Pt | null = null;
  let dualUnits = false;
  let typeFilter = new Set<string>();
  /** A18 + 2D-15: FILTER property filter — a condition tree (AND/OR groups of criteria) on top of the type filter; null = no property conditions. */
  let propFilter: Sel18.FilterNode | null = null;
  /** A18: named FILTERs (whole filter state under a name), persisted per drawing. */
  let namedFilters = new Map<string, Sel18.NamedFilter>();
  /** A18: the most recent non-empty selection set (PREVIOUS / P). */
  let prevSel: number[] = [];
  let scaleCal = 1;

  /* ── HATCH 2.0 — pattern hatching, boundary detection, hatch panel ── */
  interface HatchSettings {
    pattern: string;
    scale: number;
    angle: number;
    island: IslandStyle;
    /** When set, the pick fills with a ramp instead of a pattern. */
    gradient?: { name: string; colors: [number, number]; angle: number };
  }
  const HATCH_DEFAULTS_KEY = "obs.cad.hatchDefaults";
  function loadHatchDefaults(): HatchSettings {
    try {
      const raw = JSON.parse(localStorage.getItem(HATCH_DEFAULTS_KEY) || "{}") as Partial<HatchSettings>;
      const pattern = typeof raw.pattern === "string" && isKnownHatchPattern(raw.pattern) ? raw.pattern.toUpperCase() : DEFAULT_HATCH_PATTERN;
      const scale = Number.isFinite(raw.scale) && (raw.scale as number) > 0 ? (raw.scale as number) : 1;
      const angle = Number.isFinite(raw.angle) ? (raw.angle as number) : 0;
      const island: IslandStyle = typeof raw.island === "string" && isIslandStyle(raw.island) ? raw.island : "normal";
      return { pattern, scale, angle, island };
    } catch {
      return { pattern: DEFAULT_HATCH_PATTERN, scale: 1, angle: 0, island: "normal" };
    }
  }
  const hatchDefaults: HatchSettings = loadHatchDefaults();
  function saveHatchDefaults(): void {
    try { localStorage.setItem(HATCH_DEFAULTS_KEY, JSON.stringify(hatchDefaults)); } catch { /* private mode */ }
  }
  /** "fill" hatches what the click hits; "boundary" (BOUNDARY/BPOLY) only creates the outline. */
  let hatchMode: "fill" | "boundary" = "fill";
  /** DxfHatch authored from the panel settings for one boundary loop (pattern space). */
  function authoredHatchFor(loops: DxfPoint[][], islandStyle?: IslandStyle): Extract<DxfEntity, { type: "LWPOLYLINE" }>["hatch"] {
    const g = hatchDefaults.gradient;
    if (g) {
      return {
        solid: true,
        pattern: "SOLID",
        loops,
        gradient: {
          name: g.name,
          angle: (g.angle * Math.PI) / 180,
          shift: 0,
          single: false,
          tint: 1,
          stops: [{ pos: 0, rgb: g.colors[0] }, { pos: 1, rgb: g.colors[1] }],
        },
        ...(islandStyle && islandStyle !== "normal" ? { islandStyle } : {}),
      };
    }
    const solid = hatchDefaults.pattern === "SOLID";
    return {
      solid,
      pattern: hatchDefaults.pattern,
      angle: hatchDefaults.angle,
      scale: hatchDefaults.scale,
      loops,
      ...(islandStyle && islandStyle !== "normal" ? { islandStyle } : {}),
      ...(solid
        ? {}
        : {
            patternLines: patternDefinition(hatchDefaults.pattern) ?? undefined,
            patternSpace: true,
          }),
    };
  }
  /** "#rrggbb" or a small named set; null when the token is neither. */
  function parseGradientColor(raw?: string): number | null {
    if (!raw) return null;
    const named: Record<string, number> = {
      red: 0xdc2626, blue: 0x1d4ed8, green: 0x16a34a, orange: 0xf59e0b, amber: 0xf59e0b,
      teal: 0x0d9488, cyan: 0x0ea5e9, slate: 0x334155, grey: 0x6b7280, gray: 0x6b7280,
      white: 0xffffff, black: 0x000000, sand: 0xd6c3a1, sky: 0x38bdf8,
    };
    const t = raw.trim().toLowerCase();
    if (named[t] != null) return named[t];
    const hex = /^#?([0-9a-f]{6})$/i.exec(t);
    if (hex) return parseInt(hex[1], 16);
    const short = /^#?([0-9a-f]{3})$/i.exec(t);
    if (short) {
      const [r, g, b] = short[1].split("");
      return parseInt(`${r}${r}${g}${g}${b}${b}`, 16);
    }
    return null;
  }
  const gradientHex = (rgb: number): string => `#${(rgb >>> 0).toString(16).padStart(6, "0")}`;
  function hatchLabel(): string {
    const g = hatchDefaults.gradient;
    if (g) return `gradient ${g.name} ${gradientHex(g.colors[0])} → ${gradientHex(g.colors[1])} angle ${g.angle}°`;
    return hatchDefaults.pattern === "SOLID"
      ? "solid"
      : `${hatchDefaults.pattern} scale ${hatchDefaults.scale} angle ${hatchDefaults.angle}°`;
  }
  /** Run the boundary detector on the visible drawing at a pick point. */
  function detectBoundaryAt(wp: M.Pt): BoundaryResult {
    const geom = collectHatchGeometry(ents, visible);
    return detectLoopAt(geom, { x: wp.x, y: wp.y });
  }
  /** Boundary plus the islands inside it, for the island-aware hatch pick. */
  function detectLoopsHere(wp: M.Pt): LoopsResult {
    const geom = collectHatchGeometry(ents, visible);
    return detectLoopsAt(geom, { x: wp.x, y: wp.y });
  }
  /** One history clause naming the islands found, the style applied, and any nesting the pick landed in. */
  function islandNote(res: Extract<LoopsResult, { ok: true }>): string {
    const style = hatchDefaults.island;
    const kept = style === "ignore" ? 0 : style === "outer" ? res.islands.filter((i) => i.depth === 1).length : res.islands.length;
    const nest = res.nest > 1 ? ` The pick landed inside ${res.nest - 1} closed object(s) nested in the boundary; the innermost is the one hatched.` : "";
    if (!res.islands.length) return nest;
    const found = res.islands.map((i) => `depth ${i.depth} (area ${fmt(i.area)})`).join(", ");
    const verdict = kept === 0 ? "filled over — island detection Ignore" : `cut out — island detection ${style === "outer" ? "Outer" : "Normal"}`;
    return ` ${res.islands.length} island(s) found: ${found}; ${verdict}.${nest}`;
  }

  let selected = -1,
    hover: M.Snap | null = null,
    cursor: M.Pt | null = null;
  // Last viewport position is used to anchor the in-canvas command prompt.
  let lastPointerScreen: M.Pt = { x: 24, y: 24 };
  let pts: M.Pt[] = [];
  let results: string[] = [];
  let drawn: Array<{ kind: Tool; pts: M.Pt[]; bulges?: number[]; closed?: boolean; label?: string }> = [];
  // A7 — PLINE in-progress state: per-segment bulges/widths for the
  // polyline being drawn (segments 0..pts.length-2), the pending 3-point
  // arc (A), and the width of the NEXT segment (W sets start then end;
  // each drawn segment starts at the previous end width, like AutoCAD).
  let polySegs: Array<{ bulge: number; startW: number; endW: number }> = [];
  let polyArcStage: "off" | "mid" | "end" = "off";
  let polyArcMid: M.Pt | null = null;
  let polyNextW: { start: number; end: number } = { start: 0, end: 0 };
  // 2D-8 — RECTANG variants: chamfer/fillet/width/elevation/thickness
  // persist across RECT invocations, like AutoCAD (chamfer and fillet
  // are mutually exclusive — setting one clears the other). The Area
  // mode is one-shot: it is cleared when the rectangle is drawn or the
  // tool changes, and while it waits for its dimension only a length
  // (bare number) or W (width) is meaningful.
  let rectChamfer: { d1: number; d2: number } | null = null;
  let rectFillet: number | null = null;
  let rectWidth = 0;
  let rectElevation = 0;
  let rectThickness = 0;
  let rectArea: { area: number; length: number } | { area: number; width: number } | null = null;
  let rectAreaPending = 0;
  let rectAreaAwaitingDim = false;
  let markups: Markup[] = [];
  let hits: M.TextHit[] = [],
    hitI = -1;
  let dragging: { x: number; y: number; inViewport?: boolean } | null = null,
    winStart: { x: number; y: number } | null = null,
    winNow: { x: number; y: number } | null = null;
  let raf = 0;
  let uprightRot = 0;
  const cadGroups = new Map<string, AcadParity.CadGroup>();
  const xrefs: AcadParity.XrefRecord[] = [];
  let drawingClock = AcadParity.createClock();
  let copyBasePt: M.Pt | null = null;
  let mlineWidth = 50;
  let layerVisStack: string[][] = [];
  let refEditName: string | null = null;
  /**
   * BEDIT session (A9): while open, `ents` is the session's working copy
   * (the definition's entities, in block space) and the drawing's live
   * lists are stashed untouched. The add guards check this first, so no
   * session entity can leak into the model or a layout; closing restores
   * the stashed lists and drops the session's undo acts (2D-21: undo and
   * redo work inside a session on the session's own acts only), so the
   * outer drawing's undo history is exactly what it was when the session
   * opened.
   */
  let blockEdit: {
    session: BlockEdit9.BlockEditSession;
    savedEnts: DxfEntity[];
    savedModelEnts: DxfEntity[];
    savedLayoutI: number;
    savedBounds: M.BBox | null;
    savedModelBounds: M.BBox | null;
    savedUndoDepth: number;
    /** 2D-22: dimension-record ids that existed when the session opened — any record not in this set was authored inside the session, so its geometry lives in the block, not the model. */
    dimIdsAtOpen: Set<string>;
  } | null = null;
  const xrefManager = new AcadAdv.XrefManager();
  const dynBlocks = new AcadAdv.DynBlockStore();
  /** Dynamic-block parameter sets, authored in the editor (A9). Loaded from localStorage at startup; see saveDynParamSet. */
  const dynParamStore = new Dyn9.DynParamStore();
  try {
    const paramKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("obs.dynblock.params.")) paramKeys.push(k);
    }
    dynParamStore.loadAll((k) => localStorage.getItem(k), paramKeys);
  } catch { /* storage unavailable */ }
  const saveDynParamSet = (name: string): void => {
    const set = dynParamStore.get(name);
    try {
      if (set) localStorage.setItem(Dyn9.DYN_PARAM_KEY(name), Dyn9.DynParamStore.serialize(set));
      else localStorage.removeItem(Dyn9.DYN_PARAM_KEY(name));
    } catch { /* storage unavailable */ }
  };
  let sheetSet = AcadAdv.loadSheetSet();
  const solidMeshes: Array<{ id: string; positions: number[]; indices: number[]; height: number }> = [];



  let modelEnts: DxfEntity[] = [],
    modelIdx: M.SpatialIndex | null = null,
    modelBounds: M.BBox | null = null;
  let showText = true,
    showHatch = true,
    showLt = true,
    quick = false,
    forceColor: string | null = null;
  let cmp: { removed: Set<DxfEntity>; added: DxfEntity[] } | null = null;
  let tipEl: HTMLDivElement | null = null;
  let layoutI = -1;
  /** Last paper layout entered, so MODEL/PAPER returns to it (A13). */
  let lastPaperLayoutI = 0;
  const layoutIdxCache = new Map<number, M.SpatialIndex>();
  let press: { x: number; y: number; moved: boolean; id: number; band?: boolean; add?: boolean; cycle?: boolean; lasso?: boolean } | null = null;
  const sel = new Set<number>();
  let multipleMode = false;
  let lastCommandRaw = "";
  let selectionCyclingOn = true;
  let selectionCycleEl: HTMLDivElement | null = null;
  let selectionCycleOutside: ((event: PointerEvent) => void) | null = null;
  /** FIX constraint: entities pinned by the Parametric tab (object identity — survives index shifts). */
  const fixedEnts = new Set<DxfEntity>();
  /** Attribute definitions waiting for the next BLOCK (ATTDEF). Consumed by BLOCK. */
  let pendingAttdefs: DxfAttDef[] = [];
  /* Recorded constraints (Phase 4). Entities get a stable id the first time a relation names them; the id follows
     the object through every undoable edit (replaceEntity). Session scoped — not written to DXF/DWG. */
  const entUid = new WeakMap<DxfEntity, string>();
  let entUidSeq = 0;
  const relations: Relation[] = [];
  const uidOf = (e: DxfEntity): string => {
    let u = entUid.get(e);
    if (!u) { u = `e${++entUidSeq}`; entUid.set(e, u); }
    return u;
  };
  function recordRelation(kind: RelationKind, objs: DxfEntity[], value?: number): void {
    if (objs.length !== relationArity(kind)) return;
    const ids = objs.map(uidOf);
    // A new value for the same kind on the same object(s) replaces the old one instead of piling up conflicts.
    const same = relations.findIndex((r) => r.kind === kind && r.ids.join("|") === ids.join("|"));
    const rel: Relation = value === undefined ? { kind, ids } : { kind, ids, value };
    if (same >= 0) relations[same] = rel;
    else relations.push(rel);
    logCmd(`  · recorded as constraint #${relations.length} — GCSOLVE re-applies all, GCLIST shows them.`);
  }
  function relationEntities(): Map<string, DxfEntity> {
    const want = new Set(relations.flatMap((r) => r.ids));
    const m = new Map<string, DxfEntity>();
    for (const e of ents) { const u = entUid.get(e); if (u && want.has(u)) m.set(u, e); }
    return m;
  }
  function runSolveRelations(): void {
    if (!relations.length) { logCmd("GCSOLVE: no recorded constraints yet — apply HORIZONTAL, VERTICAL, PARALLEL, PERPENDICULAR, EQUAL, CONCENTRIC or a DC* dimension first."); return; }
    const byId = relationEntities();
    const pinned = new Set<string>();
    for (const [u, e] of byId) if (fixedEnts.has(e)) pinned.add(u);
    const res = solveRelations(byId, relations, pinned);
    for (const l of describeBridge(res, relations)) logCmd(`GCSOLVE: ${l}`);
    if (!res.updated.size) { draw(); return; }
    const before: DxfEntity[] = [], after: DxfEntity[] = [];
    for (const [u, ne] of res.updated) { const old = byId.get(u); if (old) { before.push(old); after.push(ne); } }
    // Pinned objects are excluded by construction; commitModify still refuses if one slipped in.
    commitModify(before, after);
    draw();
  }
  /** GCADD: record a relation on the current selection (keyboard-driven twin of the pick tools) and solve it. */
  function addRelationFromSelection(args: string[]): void {
    const word = (args[0] ?? "").toUpperCase();
    const kinds: Record<string, RelationKind> = {
      H: "horizontal", HORIZONTAL: "horizontal", V: "vertical", VERTICAL: "vertical", PAR: "parallel", PARALLEL: "parallel",
      PERP: "perpendicular", PERPENDICULAR: "perpendicular", EQ: "equal", EQUAL: "equal", CONC: "concentric", CONCENTRIC: "concentric",
      TAN: "tangent", TANGENT: "tangent", LEN: "length", LENGTH: "length", RAD: "radius", RADIUS: "radius", ANG: "angle", ANGLE: "angle",
    };
    const kind = kinds[word];
    if (!kind) { logCmd("GCADD: use H, V, PAR, PERP, EQ, CONC, TAN, LEN <value>, RAD <value> or ANG <degrees> with the objects selected."); return; }
    let value: number | undefined;
    if (kind === "length" || kind === "radius" || kind === "angle") {
      const v = parseFloat(args[1] ?? "");
      if (!Number.isFinite(v) || (kind !== "angle" && v <= 0)) { logCmd(`GCADD ${word}: give a ${kind === "angle" ? "number of degrees" : "positive value"}.`); return; }
      value = kind === "angle" ? (v * Math.PI) / 180 : v;
    }
    const picked = [...sel].map((i) => ents[i]).filter((e): e is DxfEntity => !!e);
    const n = relationArity(kind);
    if (picked.length < n) { logCmd(`GCADD ${word}: select ${n} object(s) first (selected: ${picked.length}).`); return; }
    // One-object relations apply to every selected object; two-object relations use the first two, in pick order.
    const groups: DxfEntity[][] = n === 1 ? picked.map((e) => [e]) : [picked.slice(0, 2)];
    const added: Relation[] = [];
    for (const g of groups) {
      const ids = g.map(uidOf);
      const rel: Relation = value === undefined ? { kind, ids } : { kind, ids, value };
      const bad = validateRelation(rel, new Map(g.map((e, i) => [ids[i]!, e])));
      if (bad) { logCmd(`GCADD: ${bad}`); continue; }
      const dup = relations.findIndex((r) => r.kind === kind && r.ids.join("|") === ids.join("|"));
      if (dup >= 0) relations.splice(dup, 1);
      relations.push(rel);
      added.push(rel);
    }
    if (!added.length) return;
    const bySize = relations.length;
    const byId = relationEntities();
    const pinned = new Set<string>();
    for (const [u, e] of byId) if (fixedEnts.has(e)) pinned.add(u);
    const res = solveRelations(byId, relations, pinned);
    if (res.status === "conflict" || res.status === "diverged" || res.status === "invalid") {
      for (const l of describeBridge(res, relations)) logCmd(`GCADD: ${l}`);
      for (const r of added) relations.splice(relations.indexOf(r), 1);
      logCmd("GCADD: not recorded.");
      return;
    }
    logCmd(`GCADD: recorded ${added.length} ${kind} constraint(s) (${bySize} in total) — ${res.status}, ${res.dof} degree(s) of freedom.`);
    runSolveRelations();
  }
  function listRelations(): void {
    if (!relations.length) { logCmd("GCLIST: no recorded constraints."); return; }
    const byId = relationEntities();
    const res = solveRelations(byId, relations, new Set());
    logCmd(`GCLIST: ${relations.length} constraint(s) — ${res.status}, ${res.dof} degree(s) of freedom.`);
    relations.forEach((r, i) => {
      const gone = r.ids.some((id) => !byId.has(id));
      const flag = gone ? "object deleted" : res.conflicting.includes(i) ? "CONFLICT" : res.redundant.includes(i) ? "redundant" : "ok";
      logCmd(`  #${i + 1} ${r.kind}${r.value !== undefined ? ` = ${fmt(r.kind === "angle" ? (r.value * 180) / Math.PI : r.value)}` : ""} — ${flag}`);
    });
  }
  /** Parametric overlay: constraint badges / FIX markers on canvas (CONSTRAINTBAR). */
  let conBarOn = true;
  let rband: { a: M.Pt; b: M.Pt } | null = null;
  let layerFilter = "";
  const ptrs = new Map<number, M.Pt>();
  let pinch = 0;

  // drawing workspace Drafting Undo / Redo Stacks
  interface UndoAction {
    type: "add" | "delete" | "modify" | "replace" | "order";
    entities?: DxfEntity[];
    /** Modify / replace: entity objects before the operation. */
    before?: DxfEntity[];
    /** Modify / replace: entity objects currently in the drawing. */
    after?: DxfEntity[];
    /** DRAWORDER: the full entity paint order before / after the reorder. */
    orderBefore?: DxfEntity[];
    orderAfter?: DxfEntity[];
    /** Space the edit was made in: -1 = model, >= 0 = layout index (A13).
     * Stamped at push time so UNDO / REDO apply in the owning space even
     * after a layout switch, instead of corrupting whichever space happens
     * to be current. */
    space?: number;
    /** 2D-21: made inside a BEDIT session. Stamped at push time; UNDO /
     * REDO inside a session only apply acts with this flag, against the
     * session's working copy — an outer act applied there would corrupt
     * the stashed model. Acts with this flag never survive the session:
     * closeBlockEdit truncates the stack to its saved depth. */
    inBlockEdit?: boolean;
    /** Block table snapshots (BLOCK / redefine): restored with the entities so undo/redo is one transaction. */
    blocksBefore?: Record<string, DxfBlockDef> | null;
    blocksAfter?: Record<string, DxfBlockDef> | null;
    /** P0-06: for a "delete" action, the index each deleted entity
     * occupied in its list before removal, parallel to `entities`
     * (captured by pushUndoAct). Undo re-inserts at those indices
     * instead of appending, so draw order survives erase/undo. */
    indices?: number[];
  }
  const snapBlocks = (): Record<string, DxfBlockDef> | null => (doc?.blocks ? { ...doc.blocks } : null);
  const restoreBlocks = (t: Record<string, DxfBlockDef> | null | undefined): void => {
    if (!doc || t === undefined) return;
    if (t) { doc.blocks = { ...t }; touchBlocks(doc.blocks); setActiveBlocks(doc.blocks); }
    else delete doc.blocks;
  };
  const undoStack: UndoAction[] = [];
  /**
   * Undo depth bound for the drawing workspace — mirrors the unified
   * EntityUndoStack (src/core/undo-stack.ts, default 100) so long sessions
   * cannot grow the stack without limit. Each entry holds references to the
   * orphaned before/after entity objects; dropping the oldest entry releases
   * them for collection. UNDO beyond the bound reports "Nothing to undo",
   * exactly like every other exhausted stack.
   */
  const MAX_UNDO_DEPTH = 200;
  const pushUndoAct = (act: UndoAction): void => {
    // Stamp the space the edit was made in (A13) — once; a redone action
    // keeps its original space instead of being re-stamped to the space
    // the redo happened to run from. Likewise the BEDIT flag (2D-21).
    if (act.space === undefined) act.space = layoutI;
    if (act.inBlockEdit === undefined) act.inBlockEdit = !!blockEdit;
    // P0-06: capture where each deleted entity sat in the live list
    // (push sites run before the list is rebound, and a redone act
    // already carries its indices, so this only runs once per act).
    // Entities are re-ordered to match their indices so the undo
    // helper can re-insert them in list order.
    if (act.type === "delete" && act.entities?.length && act.indices === undefined) {
      const paired = act.entities
        .map((e) => ({ e, i: ents.indexOf(e) }))
        .filter((p) => p.i >= 0)
        .sort((a, b) => a.i - b.i);
      if (paired.length === act.entities.length) {
        act.entities = paired.map((p) => p.e);
        act.indices = paired.map((p) => p.i);
      }
    }
    undoStack.push(act);
    if (undoStack.length > MAX_UNDO_DEPTH) undoStack.shift();
  };
  /** Undoable depth from the current context: inside a BEDIT session only
   * the session's own acts count (2D-21) — the outer acts underneath are
   * not undoable until the session closes. */
  const undoDepth = (): number => (blockEdit ? undoStack.filter((a) => a.inBlockEdit).length : undoStack.length);
  const redoDepth = (): number => (blockEdit ? redoStack.filter((a) => a.inBlockEdit).length : redoStack.length);
  let dirty = false;
  const markDirty = (): void => {
    if (!dirty) {
      dirty = true;
      hooks.onDirty(true);
    }
    try { AcadParity.touchClock(drawingClock); } catch { /* */ }
  };
  const markSaved = (): void => {
    if (dirty) {
      dirty = false;
      hooks.onDirty(false);
    }
    try { captureDrawingSession(); } catch { /* */ }
  };

  /* ── Per-drawing session: last view + layer visibility ── */
  const DRAWING_SESSION_KEY = "obs.cad.drawingSession.v1";
  type DrawingSession = {
    fileName: string;
    view: { cx: number; cy: number; scale: number; rot?: number; w?: number; h?: number };
    layoutI: number;
    /** Layers the user hid (checkbox off) or that were off/frozen when saved. */
    hiddenLayers: string[];
    frozenLayers: string[];
    offLayers: string[];
    /** Working settings: background, colour mode, snaps, grid, filters, locked layers, current layer. */
    ui?: SessionUi;
    /** Objects hidden one by one (Hide Objects), by entity-list position. */
    hiddenEnts?: SessionHiddenEntities;
    /** Named layer states (full property snapshots), persisted per drawing (A16). */
    layerStates?: Record<string, LayerMgr.LayerStateSnapshot>;
    /** Named page setups, persisted per drawing (A8). */
    pageSetups?: Record<string, DxfPageSetup>;
    /** Named selection filters (types + property criteria), persisted per drawing (A18). */
    namedFilters?: Record<string, Sel18.NamedFilter>;
    at: number;
  };
  function sessionKeyFor(fileName: string): string {
    return String(fileName || "untitled").trim().toLowerCase();
  }
  function loadSessionMap(): Record<string, DrawingSession> {
    try {
      const raw = localStorage.getItem(DRAWING_SESSION_KEY);
      if (!raw) return {};
      const o = JSON.parse(raw);
      return o && typeof o === "object" ? o : {};
    } catch {
      return {};
    }
  }
  function saveSessionMap(map: Record<string, DrawingSession>): void {
    try {
      // Cap map size (keep 40 most recent)
      const entries = Object.entries(map).sort((a, b) => (b[1].at ?? 0) - (a[1].at ?? 0));
      const trimmed: Record<string, DrawingSession> = {};
      for (const [k, v] of entries.slice(0, 40)) trimmed[k] = v;
      localStorage.setItem(DRAWING_SESSION_KEY, JSON.stringify(trimmed));
    } catch {
      /* quota */
    }
  }
  function currentUi(): SessionUi {
    return {
      bg, cmode, snapOn, gridSnapOn, orthoOn, polarOn, polarAngle, otrackOn, dynOn, lwtOn, annoScale, showGrid, showText, showHatch, showLt,
      snapModes: [...snapModes], typeFilter: [...typeFilter], propFilter: propFilter ? Sel18.cloneFilterNode(propFilter) ?? undefined : undefined, currentLayer,
      lockedLayers: doc ? doc.layers.filter((l) => l.locked).map((l) => l.name) : [],
    };
  }
  function captureDrawingSession(): void {
    if (!doc || !name) return;
    // Sync layer.off from current hidden state so DXF/DWG and next open agree
    for (const l of doc.layers) {
      if (hidden.has(l.name)) {
        // Keep frozen as frozen; mark others off
        if (!l.frozen) l.off = true;
      } else {
        l.off = false;
      }
    }
    const sess: DrawingSession = {
      fileName: name,
      view: {
        cx: view.cx,
        cy: view.cy,
        scale: view.scale,
        rot: view.rot ?? uprightRot ?? 0,
        w: view.w,
        h: view.h,
      },
      layoutI,
      hiddenLayers: [...hidden],
      frozenLayers: doc.layers.filter((l) => l.frozen).map((l) => l.name),
      offLayers: doc.layers.filter((l) => l.off).map((l) => l.name),
      ui: currentUi(),
      hiddenEnts: hiddenEntityIndexes(doc.entities, hiddenEntities),
      layerStates: layerStates.size ? LayerMgr.serializeLayerStates(layerStates) : undefined,
      namedFilters: namedFilters.size ? Sel18.serializeNamedFilters(namedFilters) : undefined,
      pageSetups: doc.pageSetups && Object.keys(doc.pageSetups).length ? Vp8.serializePageSetups(doc.pageSetups) : undefined,
      at: Date.now(),
    };
    const map = loadSessionMap();
    map[sessionKeyFor(name)] = sess;
    saveSessionMap(map);
  }
  function restoreDrawingSession(fileName: string): boolean {
    const map = loadSessionMap();
    const sess = map[sessionKeyFor(fileName)];
    if (!sess || !doc) return false;

    // Layers: only shown layers stay visible; off + frozen stay hidden
    hidden.clear();
    const hide = new Set<string>([
      ...(sess.hiddenLayers ?? []),
      ...(sess.offLayers ?? []),
      ...(sess.frozenLayers ?? []),
    ]);
    for (const l of doc.layers) {
      if (sess.frozenLayers?.includes(l.name)) l.frozen = true;
      if (sess.offLayers?.includes(l.name) || sess.hiddenLayers?.includes(l.name)) {
        if (!l.frozen) l.off = true;
      }
      // If session listed this layer as hidden/off/frozen → hide
      if (hide.has(l.name) || l.off || l.frozen) hidden.add(l.name);
    }
    // Also hide names that appear only in session (not in doc.layers yet)
    for (const n of hide) hidden.add(n);

    // Objects hidden one by one (only when the drawing has the same number of entities as when saved)
    try { for (const i of sanitizeHiddenEntities(sess.hiddenEnts, doc.entities.length)) hiddenEntities.add(doc.entities[i]); } catch { /* */ }

    // Named layer states (validated; a malformed state is dropped, never applied)
    if (sess.layerStates) {
      layerStates.clear();
      for (const [k, v] of Object.entries(LayerMgr.sanitizeLayerStates(sess.layerStates))) layerStates.set(k, v);
    }

    // Named selection filters (validated; a malformed filter is dropped, never applied)
    if (sess.namedFilters) {
      namedFilters.clear();
      for (const [k, v] of Object.entries(Sel18.sanitizeNamedFilters(sess.namedFilters))) namedFilters.set(k, v);
    }

    // Named page setups (validated; a malformed setup is dropped, never applied)
    if (sess.pageSetups) {
      doc.pageSetups = Vp8.sanitizePageSetups(sess.pageSetups);
    }

    // Working settings (validated; anything unknown or malformed is ignored)
    try {
      const u = sanitizeSessionUi(sess.ui, Object.keys(BG), M.ALL_SNAPS as readonly string[]);
      if (u.bg !== undefined) { bg = u.bg; const sel = document.querySelector<HTMLSelectElement>("[data-a=bg]"); if (sel) sel.value = bg; }
      if (u.cmode !== undefined) cmode = u.cmode;
      if (u.snapOn !== undefined) snapOn = u.snapOn;
      if (u.gridSnapOn !== undefined) gridSnapOn = u.gridSnapOn;
      if (u.orthoOn !== undefined) orthoOn = u.orthoOn;
      if (u.polarOn !== undefined) polarOn = u.polarOn;
      if (u.polarAngle !== undefined) polarAngle = u.polarAngle;
      if (u.otrackOn !== undefined) otrackOn = u.otrackOn;
      if (u.dynOn !== undefined) dynOn = u.dynOn;
      if (u.lwtOn !== undefined) lwtOn = u.lwtOn;
      if (u.annoScale !== undefined) annoScale = u.annoScale;
      if (u.showGrid !== undefined) showGrid = u.showGrid;
      if (u.showText !== undefined) showText = u.showText;
      if (u.showHatch !== undefined) showHatch = u.showHatch;
      if (u.showLt !== undefined) showLt = u.showLt;
      if (u.snapModes && u.snapModes.length) { snapModes.clear(); for (const k of u.snapModes) snapModes.add(k as M.SnapKind); }
      if (u.typeFilter) typeFilter = new Set(u.typeFilter);
      if (u.propFilter) propFilter = Sel18.sanitizeFilterNode(u.propFilter);
      if (u.currentLayer && doc.layers.some((l) => l.name === u.currentLayer)) currentLayer = u.currentLayer;
      if (u.lockedLayers) { const lk = new Set(u.lockedLayers); for (const l of doc.layers) l.locked = lk.has(l.name); }
      updateStatus();
    } catch { /* settings are a convenience; never block opening */ }

    // Layout tab
    if (typeof sess.layoutI === "number") {
      try {
        activate(sess.layoutI);
      } catch {
        /* */
      }
    }

    // Last view (same scene position / zoom / roll)
    if (sess.view && Number.isFinite(sess.view.cx) && Number.isFinite(sess.view.scale) && sess.view.scale > 0) {
      uprightRot = sess.view.rot ?? 0;
      view = {
        cx: sess.view.cx,
        cy: sess.view.cy,
        scale: sess.view.scale,
        w: view.w,
        h: view.h,
        rot: uprightRot || undefined,
      };
    }
    buildLayers();
    draw();
    logCmd(
      `Restored last view & layers (${hidden.size} hidden/frozen/off · layout ${layoutI < 0 ? "Model" : layoutI + 1}).`,
    );
    return true;
  }
  let sessionSaveTimer: number | null = null;
  function pushLayerVis(): void {
    layerVisStack.push([...hidden]);
    if (layerVisStack.length > 20) layerVisStack.shift();
  }
  // Save settings changes (snaps, grid, background, locks, ...) shortly after they happen, even if no drawing edit follows.
  let lastUiSig = "";
  window.setInterval(() => {
    if (!doc || !name) return;
    const sig = sessionUiSignature(currentUi()) + "|" + hiddenEntities.size;
    if (sig !== lastUiSig) { lastUiSig = sig; scheduleSessionSave(); }
  }, 2500);
  window.addEventListener("pagehide", () => { try { captureDrawingSession(); } catch { /* */ } });
  function scheduleSessionSave(): void {
    // A9: never persist a BEDIT session's view as the drawing's session —
    // the session's fitted block view is not the drawing's view.
    if (blockEdit) return;
    if (sessionSaveTimer != null) window.clearTimeout(sessionSaveTimer);
    sessionSaveTimer = window.setTimeout(() => {
      sessionSaveTimer = null;
      captureDrawingSession();
    }, 400);
  }


  const redoStack: UndoAction[] = [];

  // drawing workspace Command History
  const cmdHistory: string[] = [];
  let cmdHistoryIdx = -1;

  const logCmd = (msg: string, isEcho = false): void => {
    const d = document.createElement("div");
    if (isEcho) d.className = "cmd-echo";
    d.textContent = msg;
    cmdHistEl.appendChild(d);
    cmdHistEl.scrollTop = cmdHistEl.scrollHeight;
  };

  const inv = () => cmode === "invert";
  const fg = () => (bg === "white" || inv() ? 0x000000 : 0xffffff);
  const visible = (e: DxfEntity) => !hidden.has(e.layer) && !hiddenEntities.has(e) && (typeFilter.size === 0 || typeFilter.has(e.type)) && Sel18.matchesFilterTree(e, propFilter);
  /** True only while doPlot renders: non-plotting layers are skipped
   * from the plot output (A16) but stay visible on screen, in picks
   * and in exports — the flag is set around the single synchronous
   * render() call, so no other path can observe it. */
  let plotting = false;
  const shown = (e: DxfEntity) =>
    visible(e) && !(e.type === "TEXT" && !showText) && !(e.type === "LWPOLYLINE" && e.hatch && !showHatch) &&
    !(plotting && !LayerMgr.layerPlots(layerOf(e.layer)));
  const layerOf = (n: string) => doc?.layers.find((l) => l.name === n);
  /**
   * AutoCAD layer lock (parity A3): locked layers stay visible and rendered —
   * `visible` above deliberately has no lock check — but their entities are
   * never pickable, selectable, gripped or editable. Every pick / selection /
   * grip / modify choke point below uses `pickable` (or `selAccept`) instead
   * of `visible`. Snapping is NOT gated: AutoCAD lets you snap to locked
   * layers, and dimension/hatch/array reference picks only read geometry.
   */
  const isLayerLocked = (layer: string): boolean => LayerLock.isLayerLocked(doc?.layers, layer);
  const pickable = (e: DxfEntity): boolean => visible(e) && !isLayerLocked(e.layer);
  /** An entity index may enter `sel` only when its layer is not locked. */
  const selAccept = (i: number): boolean => {
    const e = ents[i];
    return !!e && !isLayerLocked(e.layer);
  };
  /** Drop entities on newly-locked layers from the selection (their grips vanish, like AutoCAD). */
  function pruneLockedFromSel(): void {
    if (!sel.size) return;
    for (const i of [...sel]) if (!selAccept(i)) sel.delete(i);
    selected = sel.size ? [...sel][sel.size - 1] : -1;
    refreshSelCount(); // 2D-32: the lock-toggle call sites do not call showProps()
  }

  function colorOf(e: DxfEntity): string {
    if (forceColor) return forceColor;
    if (cmp) return cmp.removed.has(e) ? "#ef4444" : "#6b7280";
    if (cmode === "bw") return bg === "white" ? "#000" : "#fff";
    let rgb: number;
    if (e.rgb != null) rgb = e.rgb;
    else if (e.color != null && e.color > 0 && e.color < 256) rgb = aciToRgb(e.color, fg());
    else {
      const lyr = layerOf(e.layer);
      rgb = lyr?.rgb != null ? lyr.rgb : aciToRgb(lyr?.color ?? 7, fg());
    }
    if (inv()) rgb = 0xffffff ^ rgb;
    // Plot style table active (PLOT with a CTB/STB loaded): map through the pen
    // table — forced colour, grayscale policy — like drawing workspace plot previews.
    if (cmode === "style" && plotStyle) {
      const r = resolvePlotStyle(plotStyle.table, plotEntryOf(e));
      let ch: [number, number, number] = r.color ?? rgbToChannels(rgb);
      if (r.grayscale) {
        const g = grayscaleChannel(ch);
        ch = [g, g, g];
      }
      return rgbToCss((ch[0] << 16) | (ch[1] << 8) | ch[2]);
    }
    return rgbToCss(rgb);
  }

  /** Plot style entry for an entity: CTB → ACI (entity, then layer, then 7). */
  function plotEntryOf(e: DxfEntity) {
    if (!plotStyle) return null;
    const t = plotStyle.table;
    if (t.kind === "ctb") {
      const lyr = layerOf(e.layer);
      const aci =
        e.color != null && e.color > 0 && e.color < 256
          ? e.color
          : lyr && lyr.color > 0 && lyr.color < 256
            ? lyr.color
            : 7;
      return plotStyleForAci(t, aci);
    }
    return plotStyleByName(t, "Normal");
  }

  /** Effective transparency percent for an entity (entity 440 wins over its layer's). */
  function alphaOf(e: DxfEntity): number {
    const t = e.transparency ?? layerOf(e.layer)?.transparency ?? 0;
    let a = t > 0 ? Math.max(0.1, 1 - t / 100) : 1;
    // Plot style screening (ink coverage) combines with entity transparency.
    if (cmode === "style" && plotStyle) {
      const r = resolvePlotStyle(plotStyle.table, plotEntryOf(e));
      a = Math.min(a, r.alpha);
    }
    return a;
  }

  const fmt = (v: number, p = 1) => M.formatQty(v * scaleCal, doc?.units, du, p);
  const dpr = () => window.devicePixelRatio || 1;
  const status = (m: string) => {
    busyEl.textContent = m;
    busyEl.style.display = m ? "block" : "none";
    if (m) logCmd(m);
  };

  function resize() {
    const r = cv.getBoundingClientRect(),
      d = dpr();
    cv.width = Math.max(1, Math.round(r.width * d));
    cv.height = Math.max(1, Math.round(r.height * d));
    view = { ...view, w: r.width, h: r.height };
    draw();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(cv);

  /* ── drawing workspace Rendering Engine ── */

  /* SHX text is drawn as thin single strokes (Hershey equivalents) like the native viewer; see stroke-font.ts. */
  let strokeBudget = 0;
  let hatchLinesLeft = 20000; // set per render in render()
  const strokePaths = new Map<string, Path2D>();
  function drawStrokeLine(c: CanvasRenderingContext2D, font: StrokeFont, text: string, px: number, align: string, y: number): boolean {
    if (strokeBudget <= 0 || !text) return false;
    const w = strokeLineWidth(font, text);
    if (w == null) return false;
    strokeBudget -= text.length;
    const key = font.id + "|" + text;
    let path = strokePaths.get(key);
    if (!path) {
      const polys = strokeLinePolylines(font, text);
      if (!polys) return false;
      path = new Path2D();
      for (const pl of polys) {
        pl.forEach(([gx, gy], i) => (i ? path!.lineTo(gx, gy) : path!.moveTo(gx, gy)));
        if (pl.length === 1) path.lineTo(pl[0][0] + 0.01, pl[0][1]);
      }
      if (strokePaths.size > 4000) strokePaths.clear();
      strokePaths.set(key, path);
    }
    const sc = px / CAP_UNITS;
    c.save();
    c.translate(align === "center" ? (-w * sc) / 2 : align === "right" ? -w * sc : 0, y);
    c.scale(sc, sc);
    c.strokeStyle = c.fillStyle;
    c.lineWidth = 1.1 / sc;
    c.lineCap = "round";
    c.lineJoin = "round";
    c.stroke(path);
    c.restore();
    return true;
  }

  /* ── Native XREF engine (Phase 2): references live in a store, separate from `doc`. ── */
  const xrefFiles = new Map<string, DxfDocument>();
  const xrefStore = new XrefStore(".", (p) => xrefFiles.get(p.toLowerCase()) ?? null);
  let xview: ComposedXref[] = [];
  const refreshXrefs = (): void => {
    xrefStore.hostPath = `/${name || "drawing.dxf"}`;
    xview = doc ? composeXrefs(xrefStore, { units: doc.units }) : [];
    if (doc) {
      const decl = xrefStore.list().filter((r) => !r.parent).map((r) => ({ name: r.name, path: r.path, kind: r.kind }));
      if (decl.length) doc.xrefs = decl; else delete doc.xrefs;
    }
    draw();
  };
  const pickFile = (accept: string): Promise<File | null> =>
    new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file"; input.accept = accept;
      input.onchange = () => resolve(input.files?.[0] ?? null);
      input.addEventListener("cancel", () => resolve(null));
      input.click();
    });
  async function xrefCommand(sub: string, arg: string): Promise<void> {
    if (!doc) { logCmd("XREF: open a drawing first."); return; }
    const ref = arg ? xrefStore.byName(arg.split(/\s+/)[0]!) : undefined;
    const need = (): boolean => { if (ref) return true; logCmd(`${sub}: name a reference (${xrefStore.list().map((r) => r.name).join(", ") || "none attached"}).`); return false; };
    if (sub === "XATTACH" || sub === "XOVERLAY") {
      const f = await pickFile(".dwg,.dxf");
      if (!f) { logCmd(`${sub} cancelled.`); return; }
      const r = await readCadFile(f, { nativeBlocks: true });
      const stored = `/${f.name}`.replace(/\\/g, "/");
      xrefFiles.set(stored.toLowerCase(), r.doc);
      xrefStore.hostPath = `/${name || "drawing.dxf"}`;
      const x = await xrefStore.attach(f.name, { kind: sub === "XOVERLAY" ? "overlay" : "attach" });
      markDirty(); refreshXrefs();
      logCmd(`${sub}: "${x.name}" ${x.status} · ${r.doc.entities.length} entities (kept separate from this drawing; display only — not snappable yet).`);
      return;
    }
    if (sub === "XSTATUS") {
      const rows = xrefStore.report();
      if (!rows.length) { logCmd("XSTATUS: no native external references."); return; }
      for (const x of rows) logCmd(`XSTATUS: ${"  ".repeat(x.nestedLevel)}${x.name} [${x.kind}] ${x.status.toUpperCase()} · ${x.entities} entities · ${x.path}${x.message ? " — " + x.message : ""}`);
      return;
    }
    if (!need()) return;
    const r = ref!;
    if (sub === "XUNLOAD") { xrefStore.unload(r.id); refreshXrefs(); logCmd(`XUNLOAD: "${r.name}" unloaded (definition kept).`); return; }
    if (sub === "XDETACHN") { const n = xrefStore.detach(r.id).length; markDirty(); refreshXrefs(); logCmd(`XDETACHN: removed ${n} reference(s).`); return; }
    if (sub === "XPATH") {
      const mode = (arg.split(/\s+/)[1] ?? "").toUpperCase();
      if (mode !== "REL" && mode !== "ABS") { logCmd("XPATH: usage XPATH <name> REL|ABS."); return; }
      xrefStore.convertPath(r.id, mode === "REL" ? "relative" : "absolute"); markDirty(); refreshXrefs();
      logCmd(`XPATH: "${r.name}" now stored as ${r.path}.`);
      return;
    }
    if (sub === "XRELOAD") {
      // A browser cannot re-read a path on disk: pick the (possibly updated) file again.
      const f = await pickFile(".dwg,.dxf");
      if (!f) { logCmd("XRELOAD cancelled."); return; }
      const before = xrefStore.docOf(r.id);
      const nd = (await readCadFile(f, { nativeBlocks: true })).doc;
      const key = `/${f.name}`.toLowerCase();
      xrefFiles.set(key, nd);
      await xrefStore.repath(r.id, f.name);
      refreshXrefs();
      if (before) {
        const d = compareXref(before, nd);
        logCmd(`XRELOAD: "${r.name}" ${r.status}. Changes: +${d.added} −${d.removed} =${d.unchanged}${d.layersAdded.length ? ` · new layers ${d.layersAdded.join(", ")}` : ""}${d.layersRemoved.length ? ` · removed layers ${d.layersRemoved.join(", ")}` : ""}.`);
      } else logCmd(`XRELOAD: "${r.name}" ${r.status}.`);
      return;
    }
  }

  const nativeBlocksOn = (): boolean => { try { return localStorage.getItem("obs.cad.nativeBlocks") === "1"; } catch { return false; } };
  /** >0 while drawing highlight / ghost overlays: block children then keep the caller's stroke style. */
  let inheritStyle = 0;
  /**
   * Resolved geometry of a reference with its dynamic-block parameters applied (A9).
   * Fast path: no parameter set (or an empty one) → the plain resolver.
   * Otherwise the definition's entities are evaluated in block space first,
   * then resolved with the reference transform; param blocks are not cached.
   * The base definition is never mutated by evaluation.
   */
  function resolvedDynOf(ins: DxfInsert): DxfEntity[] {
    const set = dynParamStore.get(ins.name);
    if (!set || !set.params.length) return resolvedOf(ins);
    const table = blocksOf(ins);
    const def = Dyn9.findDynBlockDef(table, ins.name);
    if (!def) return resolvedOf(ins);
    const values = Dyn9.effectiveDynValues(set, ins.dynValues);
    const evaluated = Dyn9.evaluateDynBlock(def.entities, set.params, values);
    return resolveInsert(table, ins, undefined, evaluated);
  }
  // 2D-24: bbox / pick / snap must see the same evaluated geometry the
  // canvas draws — viewer-math resolves INSERTs through this hook (its
  // plain default is resolvedOf, which returns the definition as stored
  // and is stale for heavily-moved dynamic geometry). Restored in
  // closeCadViewer.
  M.setInsertResolver(resolvedDynOf);

  /**
   * Effective values with lookup rows applied (A9): what the Properties
   * panel, the grips and the canvas all show. The module enforces a
   * lookup continuously at evaluation time, so the UI must show the
   * resolved value too — otherwise the panel would show a driven value
   * the lookup immediately overrides. Consequence: while a lookup is
   * active, its targets are owned by it — a grip drag or panel edit on
   * a driven parameter is overridden; change the lookup value instead.
   */
  function resolvedDynValues(set: Dyn9.DynParamSet, instance?: Record<string, Dyn9.DynValue>): Record<string, Dyn9.DynValue> {
    return Dyn9.resolveLookupValues(set.params, Dyn9.effectiveDynValues(set, instance));
  }

  /**
   * Entities the current BEDIT session hides for the active visibility state (A9).
   * The session shows the base definition (editable), so state hiding uses the
   * established hiddenEntities mechanism rather than removing entities from the list.
   */
  const dynHiddenSession = new Set<DxfEntity>();
  function applyDynVisibilityToSession(): void {
    if (!blockEdit) return;
    for (const e of dynHiddenSession) hiddenEntities.delete(e);
    dynHiddenSession.clear();
    const set = dynParamStore.get(blockEdit.session.name);
    if (!set) return;
    const vis = set.params.find((p): p is Dyn9.DynVisibilityParam => p.kind === "visibility");
    if (!vis) return;
    const values = resolvedDynValues(set, undefined);
    const state = vis.states.find((s) => s.name === String(values[vis.id] ?? ""));
    if (!state) return;
    for (const i of state.hidden) {
      const e = ents[i];
      if (e) {
        hiddenEntities.add(e);
        dynHiddenSession.add(e);
      }
    }
  }

  /** Set a parameter's default value, keeping the param's own `value` and the set's `values` record in sync (A9). */
  function setDynDefault(set: Dyn9.DynParamSet, paramId: string, value: Dyn9.DynValue): void {
    set.values[paramId] = value;
    const p = set.params.find((q) => q.id === paramId);
    if (p) p.value = value;
  }

  /** Set a block's visibility parameter to a named state (A9); false when the block has no such state. */
  function setDynVisibilityState(blockName: string, stateName: string): boolean {
    const set = dynParamStore.get(blockName);
    const vis = set?.params.find((p): p is Dyn9.DynVisibilityParam => p.kind === "visibility");
    const st = vis?.states.find((s) => s.name.toUpperCase() === stateName.toUpperCase());
    if (!set || !vis || !st) return false;
    setDynDefault(set, vis.id, st.name);
    dynParamStore.set(set);
    saveDynParamSet(blockName);
    if (blockEdit && blockEdit.session.name.toUpperCase() === blockName.toUpperCase()) applyDynVisibilityToSession();
    draw();
    showProps();
    return true;
  }

  const drawPlain = (c: CanvasRenderingContext2D, e: DxfEntity, v: M.View): void => {
    inheritStyle++;
    try { drawEntity(c, e, v); } finally { inheritStyle--; }
  };

  function drawEntity(c: CanvasRenderingContext2D, e: DxfEntity, v: M.View, flipY = true): void {
    const P = (x: number, y: number) => M.worldToScreen(v, x, y);
    c.beginPath();
    switch (e.type) {
      // Native block reference: geometry is resolved lazily from doc.blocks (never copied into the drawing).
      // A9: parameters are evaluated in block space first (resolvedDynOf).
      case "INSERT": {
        const kids = resolvedDynOf(e);
        if (!kids.length) {
          const p = P(e.position.x, e.position.y);
          c.moveTo(p.x - 4, p.y); c.lineTo(p.x + 4, p.y); c.moveTo(p.x, p.y - 4); c.lineTo(p.x, p.y + 4);
          c.stroke();
          break;
        }
        c.save();
        for (const k of kids) {
          if (!shown(k)) continue;
          // The same sub-pixel cull the expanded path applies to every entity:
          // a child smaller than 0.4 px on both axes is not drawn. Without it a
          // kept reference drew its whole definition, sub-pixel strokes
          // included, so the native frame carried faint marks the expanded one
          // had culled.
          if (k.type !== "POINT") {
            const kb = M.entityBBox(k);
            if ((kb.maxX - kb.minX) * v.scale < 0.4 && (kb.maxY - kb.minY) * v.scale < 0.4) continue;
          }
          if (!inheritStyle) {
            // A child of a reference is drawn exactly as it would be if the
            // reference had been expanded: its own colour, lineweight, dash and
            // alpha. Carrying the reference's lineweight here made every line in
            // a block stroke at the reference's width, so the same drawing came
            // out with heavier lines on the native path than on the expanded one.
            const col = colorOf(k);
            c.strokeStyle = col;
            c.fillStyle = col;
            c.setLineDash(dashFor(k, v));
            c.lineWidth = lwtOn && !(k.type === "LWPOLYLINE" && k.hatch) ? lineweightPxFor(k) : lwtOn ? lw : 1;
            c.globalAlpha = alphaOf(k);
          }
          drawEntity(c, k, v, flipY);
        }
        c.globalAlpha = 1;
        c.setLineDash([]);
        c.restore();
        break;
      }
      case "LINE": {
        const a = P(e.start.x, e.start.y),
          b = P(e.end.x, e.end.y);
        c.moveTo(a.x, a.y);
        c.lineTo(b.x, b.y);
        c.stroke();
        break;
      }
      // RAY / XLINE: infinite construction lines, drawn edge-to-edge like
      // native CAD by clipping the infinite line against the current view.
      case "RAY":
      case "XLINE": {
        const seg = M.infiniteLineSegment(e, v);
        if (seg) {
          const a = P(seg[0].x, seg[0].y),
            b = P(seg[1].x, seg[1].y);
          c.moveTo(a.x, a.y);
          c.lineTo(b.x, b.y);
          c.stroke();
        }
        break;
      }
      case "CIRCLE": {
        const p = P(e.center.x, e.center.y);
        c.arc(p.x, p.y, e.radius * v.scale, 0, Math.PI * 2);
        c.stroke();
        break;
      }
      case "ARC": {
        const p = P(e.center.x, e.center.y);
        const sw = (M.arcSweepDeg(e.startAngle, e.endAngle) * Math.PI) / 180,
          s = (-e.startAngle * Math.PI) / 180 - ((v.rot ?? 0) * Math.PI) / 180;
        c.arc(p.x, p.y, e.radius * v.scale, s, s - sw, true);
        c.stroke();
        break;
      }
      case "LWPOLYLINE": {
        if (e.hatch) {
          drawHatch(c, e, v);
          break;
        }
        if (e.placeholder) {
          // A stand-in for something the file carries but we cannot draw (a
          // proxy: an AEC wall, door or window). Dashed frame, diagonals and
          // the class name - the same treatment as a missing raster image, so
          // a placeholder never reads as drawn geometry.
          const pts = e.points.map((q) => P(q.x, q.y));
          if (pts.length > 2) {
            c.save();
            c.setLineDash([6, 4]);
            c.beginPath();
            pts.forEach((q, i) => (i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y)));
            c.closePath();
            c.stroke();
            const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
            const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
            c.beginPath();
            c.moveTo(x0, y0); c.lineTo(x1, y1);
            c.moveTo(x1, y0); c.lineTo(x0, y1);
            c.stroke();
            if (x1 - x0 > 30 && y1 - y0 > 12) {
              c.setLineDash([]);
              c.fillStyle = `#${fg().toString(16).padStart(6, "0")}`;
              c.font = "11px system-ui, sans-serif";
              c.textAlign = "center";
              c.textBaseline = "middle";
              c.fillText(e.placeholder.cls, (x0 + x1) / 2, (y0 + y1) / 2);
            }
            c.restore();
          }
          break;
        }
        // A7: bulged segments render as their tessellated arcs (not
        // chords), and each segment strokes at its own width — a hairline
        // polyline strokes once at the entity lineweight, a wide one
        // strokes in runs at the width interpolated along the segment,
        // so a taper visibly tapers and an arc stays thick along its curve.
        const segs = Poly.displaySegments(e);
        if (!segs.length) break;
        if (!segs.some((s) => s.startWidth > 0 || s.endWidth > 0)) {
          // Hairline: one continuous path (miter joins, as before)
          // through the tessellated points, so arcs render as arcs.
          const pts = Poly.displayPoints(e).map((q) => P(q.x, q.y));
          if (e.closed && pts.length > 2) pts.push(pts[0]);
          c.beginPath();
          pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
          c.stroke();
          break;
        }
        const baseW = c.lineWidth;
        c.save();
        for (const seg of segs) {
          const sp = seg.points.map((q) => P(q.x, q.y));
          const w0 = Math.max(seg.startWidth, 0) * v.scale;
          const w1 = Math.max(seg.endWidth, 0) * v.scale;
          if (w0 <= 0 && w1 <= 0) {
            c.lineWidth = baseW;
            c.beginPath();
            sp.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
            c.stroke();
            continue;
          }
          c.lineCap = "round";
          c.lineJoin = "round";
          const total = sp.reduce((a, p, i) => (i ? a + Math.hypot(p.x - sp[i - 1].x, p.y - sp[i - 1].y) : 0), 0) || 1;
          let acc = 0;
          for (let i = 0; i + 1 < sp.length; i++) {
            const a = sp[i], b = sp[i + 1];
            const len = Math.hypot(b.x - a.x, b.y - a.y);
            // A straight segment gets 8 runs so its taper shows; an arc
            // already has a run per tessellation chord.
            const steps = sp.length === 2 ? 8 : 1;
            for (let s = 0; s < steps; s++) {
              const mid = (acc + (len * (s + 0.5)) / steps) / total;
              c.lineWidth = Math.max(1, w0 + (w1 - w0) * mid);
              c.beginPath();
              c.moveTo(a.x + ((b.x - a.x) * s) / steps, a.y + ((b.y - a.y) * s) / steps);
              c.lineTo(a.x + ((b.x - a.x) * (s + 1)) / steps, a.y + ((b.y - a.y) * (s + 1)) / steps);
              c.stroke();
            }
            acc += len;
          }
        }
        c.restore();
        break;
      }
      case "POINT": {
        const p = P(e.position.x, e.position.y);
        c.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
        break;
      }
      case "TEXT": {
        // 2D-30: the annotation scale sizes the rendered glyphs — the
        // stored height stays nominal (the same text renders at the right
        // paper size at any scale), so every height-derived screen term
        // in this case uses ts, never the bare view scale.
        const ts = v.scale * annoScale;
        const px = e.height * ts;
        const o = M.textOrigin(e);
        // Native CAD keeps drawing real glyphs at any zoom: only go to a
        // placeholder stroke when the text would be sub-pixel on screen.
        if (px < 0.75) {
          const p = P(e.position.x, e.position.y);
          const w = M.textBox(e).w * ts;
          const ox = o.dx * ts;
          c.moveTo(p.x + ox, p.y);
          c.lineTo(p.x + ox + w, p.y);
          c.stroke();
          break;
        }
        const p = P(e.position.x, e.position.y);
        c.save();
        c.translate(p.x, p.y);
        c.rotate((-(e.rotation ?? 0) * Math.PI) / 180 - ((v.rot ?? 0) * Math.PI) / 180);
        if (e.backwards) c.scale(-1, 1);
        if (e.upsideDown) c.scale(1, -1);
        c.font = M.textFontCss(e, Math.min(px, 600));
        if (e.widthFactor && e.widthFactor > 0 && e.widthFactor !== 1) c.scale(e.widthFactor, 1);
        if (e.oblique) c.transform(1, 0, -Math.tan((e.oblique * Math.PI) / 180), 1, 0, 0);
        c.textAlign = e.align ?? "left";
        c.textBaseline = "alphabetic";
        {
          // Visual lines as runs: explicit breaks + the MTEXT column wrap, the
          // same view drawing, hit-testing and the bbox all share (M.textRuns).
          const lines = M.textRuns(e);
          const bl = M.textLineBaselines(e);
          // Express Tools TEXTMASK: paint a background-coloured box behind the
          // glyphs so the text stays readable over dense linework.
          if (e.mask && bl.length) {
            const wpx = Math.max(1, ...lines.map((ls) => c.measureText(ls.map((r) => r.text).join("")).width));
            const top = -bl[0] * ts - px * 0.85;
            const bot = -bl[bl.length - 1] * ts + px * 0.25;
            const xoff = (e.align ?? "left") === "center" ? -wpx / 2 : (e.align ?? "left") === "right" ? -wpx : 0;
            c.save();
            c.fillStyle = BG[bg] ?? "#212830";
            c.fillRect(xoff - px * 0.15, top, wpx + px * 0.3, Math.max(px, bot - top));
            c.restore();
          }
          const styled = !!e.runs?.some((r) => r.color != null || r.rgb != null || r.bold || r.italic);
          if (!styled) {
            const shx = px >= 5 ? strokeFontFor(e.font) : undefined;
            for (let li = 0; li < lines.length; li++) {
              const lineText = lines[li].map((r) => r.text).join("");
              if (shx && drawStrokeLine(c, shx, lineText, Math.min(px, 600), e.align ?? "left", -bl[li] * ts)) continue;
              c.fillText(lineText, 0, -bl[li] * ts);
            }
          } else {
            // Inline \\C / \\f codes: paint run by run with its own colour and
            // weight, aligned by the canvas' own measurements like native CAD.
            // paintEntities already set fillStyle to the entity colour — keep it
            // as the fallback for bare runs and restore it after each line.
            const base = c.fillStyle;
            c.textAlign = "left";
            for (let li = 0; li < lines.length; li++) {
              const line = lines[li];
              if (!line.length) continue;
              const pxs = Math.min(px, 600);
              const widths = line.map((r) => {
                c.font = M.textFontCss(r.bold != null || r.italic != null ? { ...e, bold: r.bold, italic: r.italic } : e, pxs);
                return c.measureText(r.text).width;
              });
              const total = widths.reduce((a, b) => a + b, 0);
              let x = e.align === "center" ? -total / 2 : e.align === "right" ? -total : 0;
              line.forEach((r, ri) => {
                if (r.bold != null || r.italic != null)
                  c.font = M.textFontCss({ ...e, bold: r.bold, italic: r.italic }, pxs);
                c.fillStyle = r.rgb != null ? rgbToCss(r.rgb & 0xffffff) : r.color != null ? rgbToCss(aciToRgb(r.color, fg())) : base as string;
                c.fillText(r.text, x, -bl[li] * ts);
                x += widths[ri];
              });
              c.fillStyle = base;
            }
          }
        }
        c.restore();
        break;
      }
      case "IMAGE": {
        // A raster image reference. With the raster supplied it is drawn through
        // the image's own pixel axes (u, v), so rotation and scale come from the
        // file; without it, the frame, its diagonals and the file name stand in
        // for it so the placement is still visible.
        const p0 = P(e.position.x, e.position.y);
        const pu = P(e.position.x + e.u.x, e.position.y + e.u.y);
        const pv = P(e.position.x + e.v.x, e.position.y + e.v.y);
        const key = imageKeyOf(e.file);
        const hit = key ? imageStore.get(key) : undefined;
        if (hit) {
          c.save();
          // The clip boundary is stored in world coordinates, so it clips in
          // screen space before the pixel-to-world transform is applied.
          if (e.clip && e.clip.length > 2) {
            c.beginPath();
            e.clip.forEach((q, i) => { const sp = P(q.x, q.y); i ? c.lineTo(sp.x, sp.y) : c.moveTo(sp.x, sp.y); });
            c.closePath();
            c.clip();
          }
          c.beginPath();
          c.rect(p0.x, p0.y, pu.x - p0.x, pu.y - p0.y);
          c.transform(pu.x - p0.x, pu.y - p0.y, pv.x - p0.x, pv.y - p0.y, p0.x, p0.y);
          c.drawImage(hit.img, 0, 0, e.pixelSize.w, e.pixelSize.h);
          c.restore();
          break;
        }
        const corners = [
          p0,
          { x: p0.x + (pu.x - p0.x) * e.pixelSize.w, y: p0.y + (pu.y - p0.y) * e.pixelSize.w },
          { x: p0.x + (pu.x - p0.x) * e.pixelSize.w + (pv.x - p0.x) * e.pixelSize.h, y: p0.y + (pu.y - p0.y) * e.pixelSize.w + (pv.y - p0.y) * e.pixelSize.h },
          { x: p0.x + (pv.x - p0.x) * e.pixelSize.h, y: p0.y + (pv.y - p0.y) * e.pixelSize.h },
        ];
        c.beginPath();
        corners.forEach((q, i) => (i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y)));
        c.closePath();
        c.moveTo(corners[0].x, corners[0].y);
        c.lineTo(corners[2].x, corners[2].y);
        c.moveTo(corners[1].x, corners[1].y);
        c.lineTo(corners[3].x, corners[3].y);
        c.stroke();
        if (e.file) {
          const label = e.file.split(/[\\/]/).pop() ?? e.file;
          const mid = { x: (corners[0].x + corners[2].x) / 2, y: (corners[0].y + corners[2].y) / 2 };
          c.save();
          c.fillStyle = `#${fg().toString(16).padStart(6, "0")}`;
          c.font = "11px system-ui, sans-serif";
          c.textAlign = "center";
          c.textBaseline = "middle";
          c.fillText(label, mid.x, mid.y);
          c.restore();
        }
        break;
      }
      case "TABLE": {
        // One editable table: the grid, a shaded + bold header row, and the
        // cell text in the table's own frame (rotation included). Cell text
        // is clipped to its cell so a long value cannot spill over the grid.
        const gpt = (lx: number, ly: number): { x: number; y: number } => {
          const q = tablePoint(e, lx, ly);
          return P(q.x, q.y);
        };
        const xs = [0];
        for (const w of e.colWidths) xs.push(xs[xs.length - 1] + w);
        const ys = [0];
        for (const h of e.rowHeights) ys.push(ys[ys.length - 1] + h);
        const W = xs[xs.length - 1], H = ys[ys.length - 1];
        if (e.headerRow && e.rowHeights.length) {
          const h0 = e.rowHeights[0];
          c.save();
          c.fillStyle = "rgba(148,163,184,0.18)";
          c.beginPath();
          [gpt(0, 0), gpt(W, 0), gpt(W, h0), gpt(0, h0)].forEach((s, i) => {
            i ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y);
          });
          c.closePath();
          c.fill();
          c.restore();
        }
        c.beginPath();
        for (const y of ys) {
          const a = gpt(0, y), b = gpt(W, y);
          c.moveTo(a.x, a.y);
          c.lineTo(b.x, b.y);
        }
        for (const x of xs) {
          const a = gpt(x, 0), b = gpt(x, H);
          c.moveTo(a.x, a.y);
          c.lineTo(b.x, b.y);
        }
        c.stroke();
        const th = tableTextHeight(e);
        const pxH = th * v.scale;
        if (pxH >= 0.75) {
          const rot = ((-(e.rotation ?? 0) * Math.PI) / 180 - ((v.rot ?? 0) * Math.PI) / 180);
          for (let r = 0; r < e.rowHeights.length; r++) {
            for (let col = 0; col < e.colWidths.length; col++) {
              const value = e.cells[r]?.[col] ?? "";
              if (!value) continue;
              const tp = cellTextPoint(e, r, col);
              const sp = P(tp.x, tp.y);
              c.save();
              c.translate(sp.x, sp.y);
              c.rotate(rot);
              const fake = { type: "TEXT", layer: e.layer, position: e.position, height: th, value, bold: e.headerRow && r === 0 } as Extract<DxfEntity, { type: "TEXT" }>;
              c.font = M.textFontCss(fake, Math.min(pxH, 600));
              c.textAlign = "left";
              c.textBaseline = "middle";
              // Clip to the cell: the corners mapped back into this
              // translated + rotated frame, so a long value cannot spill
              // over the grid even on a rotated table.
              const local = (lx: number, ly: number): { x: number; y: number } => {
                const s = gpt(lx, ly);
                const dx = s.x - sp.x, dy = s.y - sp.y;
                const cos = Math.cos(-rot), sin = Math.sin(-rot);
                return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
              };
              c.beginPath();
              [local(xs[col], ys[r]), local(xs[col + 1], ys[r]), local(xs[col + 1], ys[r + 1]), local(xs[col], ys[r + 1])].forEach((q, i) => {
                i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y);
              });
              c.closePath();
              c.clip();
              c.fillText(value, 0, 0);
              c.restore();
            }
          }
        }
        break;
      }
      case "DIMENSION": {
        // 2D-22: a DIMENSION entity inside a block definition draws from
        // its definition points — the record is rebuilt with the inverse
        // of the save mapping and rendered by the same geometry builder
        // the live dimension tools use. Without this a block dimension
        // would be invisible in every reference (drawEntity has no other
        // DIMENSION handling: the model only ever draws dimension geometry
        // as LINE/TEXT via its live records).
        const rec = DIM.dimRecordOfDimension(e);
        if (!rec) break;
        const style = dimStyleList.find((s) => s.name === e.styleName) ?? dimStyleList[0];
        for (const g of DIM.buildDimEntities(rec, style, e.text ?? "")) drawEntity(c, g, v, flipY);
        break;
      }
    }
  }

  const visibleBox = (v: M.View): M.BBox => {
    // All four corners: under a view rotation the frustum un-maps to a
    // rotated quad — two corners alone would cull visible content.
    const cs = [M.screenToWorld(v, 0, 0), M.screenToWorld(v, v.w, 0), M.screenToWorld(v, v.w, v.h), M.screenToWorld(v, 0, v.h)];
    return {
      minX: Math.min(...cs.map((p) => p.x)),
      maxX: Math.max(...cs.map((p) => p.x)),
      minY: Math.min(...cs.map((p) => p.y)),
      maxY: Math.max(...cs.map((p) => p.y)),
    };
  };

  function drawHatch(
    c: CanvasRenderingContext2D,
    e: Extract<DxfEntity, { type: "LWPOLYLINE" }>,
    v: M.View,
  ): void {
    const h = e.hatch!;
    c.save();
    c.beginPath();
    for (const loop of h.loops) {
      loop.forEach((q, i) => {
        const p = M.worldToScreen(v, q.x, q.y);
        i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y);
      });
      c.closePath();
    }
    const fams = h.solid
      ? []
      : h.patternLines?.length
        ? (h.patternSpace
            ? transformToDrawingSpace(h.patternLines, h.angle ?? 0, h.scale ?? 1)
            : h.patternLines
          ).map((f) => ({ angle: (f.angle * 180) / Math.PI, spacing: Math.hypot(f.offset[0], f.offset[1]) }))
        : M.hatchFamilies(h.pattern, h.angle, h.scale);
    if (h.wipeout) { c.fillStyle = BG[bg] || BG.drafting; c.fill("evenodd"); }
    else if (h.solid && h.gradient) {
      const bb = M.entityBBox(e), ramp = M.gradientRamp(h.gradient, bb);
      if (ramp) {
        const a = M.worldToScreen(v, ramp.x0, ramp.y0), b = M.worldToScreen(v, ramp.x1, ramp.y1);
        // Spherical and hemispherical ramps are radial about the hatch's box.
        const gr = ramp.radial
          ? c.createRadialGradient((a.x + b.x) / 2, (a.y + b.y) / 2, 0, (a.x + b.x) / 2, (a.y + b.y) / 2, Math.hypot(b.x - a.x, b.y - a.y) / 2)
          : c.createLinearGradient(a.x, a.y, b.x, b.y);
        for (const st of ramp.stops) gr.addColorStop(Math.min(1, Math.max(0, st.o)), "#" + (st.rgb & 0xffffff).toString(16).padStart(6, "0"));
        c.fillStyle = gr;
      }
      c.fill("evenodd");
    }
    else if (h.solid) c.fill("evenodd");
    else {
      // Patterned hatch: the lines are always drawn, whatever the zoom. This
      // used to swap to a 0.35 fill once the lines were under 3 px apart, and
      // at sheet zoom every ordinary architectural hatch crosses that line, so
      // a hatch read as a solid fill (#893). The only fill left is a 0.10
      // underlay while the lines are still a readable distance apart; below a
      // pixel apart they merge into the tone by themselves.
      const pfams = h.patternLines?.length
        ? (h.patternSpace ? transformToDrawingSpace(h.patternLines, h.angle ?? 0, h.scale ?? 1) : h.patternLines)
        : [];
      const spacingWorld = pfams.length
        ? Math.min(...pfams.map((f) => Math.hypot(f.offset[0], f.offset[1])))
        : Math.min(...fams.map((f) => f.spacing));
      const spacingPx = spacingWorld * v.scale;
      const underlay = M.hatchUnderlayAlpha(spacingPx);
      if (underlay > 0) {
        c.globalAlpha = underlay;
        c.fill("evenodd");
        c.globalAlpha = 1;
      }
      c.clip("evenodd");
      const vb = visibleBox(v),
        eb = M.entityBBox(e);
      const box = {
        minX: Math.max(vb.minX, eb.minX),
        minY: Math.max(vb.minY, eb.minY),
        maxX: Math.min(vb.maxX, eb.maxX),
        maxY: Math.min(vb.maxY, eb.maxY),
      };
      if (box.minX <= box.maxX && box.minY <= box.maxY) {
        c.lineWidth = Math.max(0.6, lw * 0.6);
        c.setLineDash([]);
        // The lines are always drawn, and the amount of work is bounded by the
        // screen area the hatch covers rather than by the file: one line per
        // 64 px2 of visible hatch, at least 8, at most HATCH_MAX_SEGMENTS. A
        // denser pattern is thinned evenly (skipped at the source, never
        // generated and dropped), so the tone survives at every zoom while the
        // total for a frame stays a property of the viewport. Bounding each
        // hatch on its own was not enough: a layout with hundreds of hatches
        // could still ask for millions of lines and die while fitting (#894).
        const spanPx = Math.hypot(box.maxX - box.minX, box.maxY - box.minY) * v.scale;
        const areaPx = Math.max(0, box.maxX - box.minX) * Math.max(0, box.maxY - box.minY) * v.scale * v.scale;
        // What is left of this render's budget, and no more than this hatch's
        // share of the screen. When the frame is spent, the remaining hatches
        // keep their underlay so the area still reads as hatched - coarser,
        // never silently blank.
        const lineBudget = Math.min(M.hatchLineBudget(areaPx), Math.max(0, hatchLinesLeft));
        if (lineBudget < 8) {
          c.restore();
          return;
        }
        hatchLinesLeft -= lineBudget;
        const stride = M.hatchLineStride(spanPx, spacingPx, lineBudget);
        const segs: Array<[number, number, number, number]> = pfams.length
          ? M.hatchPatternLineSegments(
              box,
              stride > 1
                ? pfams.map((f) => ({ ...f, offset: [f.offset[0] * stride, f.offset[1] * stride] }))
                : pfams,
              lineBudget + 8,
            )
          : fams.flatMap((f) => M.hatchLineSegments(box, f.angle, f.spacing * stride, lineBudget + 8));
        c.beginPath();
        for (const sg of segs) {
          const a = M.worldToScreen(v, sg[0], sg[1]),
            b = M.worldToScreen(v, sg[2], sg[3]);
          c.moveTo(a.x, a.y);
          c.lineTo(b.x, b.y);
        }
        c.stroke();
      }
    }
    c.restore();
  }

  const dashFor = (e: DxfEntity, v: M.View): number[] =>
    !doc || !showLt || (e.type === "LWPOLYLINE" && e.hatch)
      ? []
      : M.resolveDash(
          e.lineType ?? layerOf(e.layer)?.lineType,
          doc.linetypes,
          (doc.ltscale ?? 1) * (e.ltScale ?? 1),
          v.scale,
        );

  function paintEntities(
    c: CanvasRenderingContext2D,
    v: M.View,
    list: DxfEntity[],
    ix: M.SpatialIndex | null,
    cull: M.BBox,
    skipSel: boolean,
    // 2D-6: extra layers hidden for this paint only (a viewport's frozen
    // layers). The global `hidden` set is untouched — the freeze applies
    // through one viewport, never to model space or other viewports.
    extraHidden?: ReadonlySet<string>,
  ): void {
    const paintAt = (i: number): void => {
      const e = list[i];
      if (!e || !shown(e) || (extraHidden && extraHidden.has(e.layer)) || (skipSel && sel.has(i))) return;
      // The viewport query has already culled ordinary geometry. Construction
      // lines are deliberately included by queryIndexBox and clipped per view.
      if (ix && e.type !== "RAY" && e.type !== "XLINE") {
        const bb = ix.boxes[i];
        if (!bb) return;
        if (
          e.type !== "POINT" &&
          (bb.maxX - bb.minX) * v.scale < 0.4 &&
          (bb.maxY - bb.minY) * v.scale < 0.4
        ) return;
      }
      const col = colorOf(e);
      c.strokeStyle = col;
      c.fillStyle = col;
      c.setLineDash(dashFor(e, v));
      c.lineWidth = lwtOn && !(e.type === "LWPOLYLINE" && e.hatch) ? lineweightPxFor(e) : lwtOn ? lw : 1;
      c.globalAlpha = alphaOf(e);
      drawEntity(c, e, v);
      c.globalAlpha = 1;
    };
    if (ix) {
      for (const i of M.queryIndexBox(ix, list, cull)) paintAt(i);
    } else {
      for (let i = 0; i < list.length; i++) paintAt(i);
    }
    c.setLineDash([]);
    c.lineWidth = lwtOn ? lw : 1;
    c.globalAlpha = 1;
  }

  /** Paints the drawing workspace major/minor grid and red/green axes through (0,0) */
  function paintGrid(c: CanvasRenderingContext2D, v: M.View): void {
    const st = userGridStep && userGridStep > 0 ? userGridStep : M.gridStep(v.scale),
      tl = M.screenToWorld(v, 0, 0),
      br = M.screenToWorld(v, v.w, v.h);
    c.save();

    // Minor grid lines
    c.strokeStyle = "rgba(255,255,255,0.06)";
    c.lineWidth = 1;
    c.beginPath();
    for (let x = Math.ceil(tl.x / st) * st; x <= br.x; x += st) {
      const p = M.worldToScreen(v, x, 0).x;
      c.moveTo(p, 0);
      c.lineTo(p, v.h);
    }
    for (let y = Math.ceil(br.y / st) * st; y <= tl.y; y += st) {
      const p = M.worldToScreen(v, 0, y).y;
      c.moveTo(0, p);
      c.lineTo(v.w, p);
    }
    c.stroke();

    // Major grid lines (every 5 steps)
    const majorSt = st * 5;
    c.strokeStyle = "rgba(255,255,255,0.12)";
    c.beginPath();
    for (let x = Math.ceil(tl.x / majorSt) * majorSt; x <= br.x; x += majorSt) {
      const p = M.worldToScreen(v, x, 0).x;
      c.moveTo(p, 0);
      c.lineTo(p, v.h);
    }
    for (let y = Math.ceil(br.y / majorSt) * majorSt; y <= tl.y; y += majorSt) {
      const p = M.worldToScreen(v, 0, y).y;
      c.moveTo(0, p);
      c.lineTo(v.w, p);
    }
    c.stroke();

    // drawing workspace Colored Axes passing through (0,0): X is Red, Y is Green
    const originScreen = M.worldToScreen(v, 0, 0);
    if (originScreen.y >= 0 && originScreen.y <= v.h) {
      c.strokeStyle = "rgba(239, 68, 68, 0.55)"; // Red X-axis
      c.beginPath();
      c.moveTo(0, originScreen.y);
      c.lineTo(v.w, originScreen.y);
      c.stroke();
    }
    if (originScreen.x >= 0 && originScreen.x <= v.w) {
      c.strokeStyle = "rgba(34, 197, 94, 0.55)"; // Green Y-axis
      c.beginPath();
      c.moveTo(originScreen.x, 0);
      c.lineTo(originScreen.x, v.h);
      c.stroke();
    }

    c.restore();
  }

  /** Paints the drawing workspace UCS icon at the bottom-left corner */
  function paintUcsIcon(c: CanvasRenderingContext2D, v: M.View): void {
    const x0 = 42;
    const y0 = v.h - 42;
    const len = 34;

    c.save();
    c.lineWidth = 2;

    // X axis (Red)
    c.strokeStyle = "#ef4444";
    c.fillStyle = "#ef4444";
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x0 + len, y0);
    c.stroke();
    // Arrowhead X
    c.beginPath();
    c.moveTo(x0 + len, y0);
    c.lineTo(x0 + len - 6, y0 - 3);
    c.lineTo(x0 + len - 6, y0 + 3);
    c.closePath();
    c.fill();
    c.font = "bold 11px system-ui, sans-serif";
    c.fillText("X", x0 + len + 4, y0 + 4);

    // Y axis (Green)
    c.strokeStyle = "#22c55e";
    c.fillStyle = "#22c55e";
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x0, y0 - len);
    c.stroke();
    // Arrowhead Y
    c.beginPath();
    c.moveTo(x0, y0 - len);
    c.lineTo(x0 - 3, y0 - len + 6);
    c.lineTo(x0 + 3, y0 - len + 6);
    c.closePath();
    c.fill();
    c.fillText("Y", x0 - 4, y0 - len - 4);

    // Center origin square
    c.strokeStyle = origin ? "#38bdf8" : "#94a3b8";
    c.strokeRect(x0 - 3, y0 - 3, 6, 6);
    c.font = "9px system-ui";
    c.fillStyle = origin ? "#38bdf8" : "#94a3b8";
    c.fillText(origin ? "UCS" : "W", x0 + 5, y0 + 12);

    c.restore();
  }

  /** Paints drawing workspace Infinite Crosshairs with central Pickbox */
  function paintDrawingCrosshairs(c: CanvasRenderingContext2D, v: M.View): void {
    if (!cursor) return;
    const cp = M.worldToScreen(v, cursor.x, cursor.y);
    const boxSize = 8;
    const halfBox = boxSize / 2;

    c.save();
    c.strokeStyle = "rgba(255, 255, 255, 0.65)";
    c.lineWidth = 1;

    // Pickbox
    c.strokeRect(cp.x - halfBox, cp.y - halfBox, boxSize, boxSize);

    // Infinite horizontal line (broken around pickbox)
    c.beginPath();
    c.moveTo(0, cp.y);
    c.lineTo(cp.x - halfBox, cp.y);
    c.moveTo(cp.x + halfBox, cp.y);
    c.lineTo(v.w, cp.y);

    // Infinite vertical line (broken around pickbox)
    c.moveTo(cp.x, 0);
    c.lineTo(cp.x, cp.y - halfBox);
    c.moveTo(cp.x, cp.y + halfBox);
    c.lineTo(cp.x, v.h);
    c.stroke();

    c.restore();
  }

  /** Paints Dynamic Input HUD attached to cursor (F12) */
  function paintDynamicInput(c: CanvasRenderingContext2D, v: M.View): void {
    if (!cursor || !dynOn || !doc) return;
    const cp = M.worldToScreen(v, cursor.x, cursor.y);
    const xOffset = 18;
    const yOffset = 18;

    let text1 = "";
    let text2 = "";

    // The HUD reads in the drawing's own UCS, the same frame as the status bar:
    // two coordinate readouts disagreeing on one screen is a defect of its own.
    const hudPt = docUcs ? M.worldToUcs({ x: cursor.x, y: cursor.y }, docUcs) : cursor;
    const ax = M.convertLength(hudPt.x * scaleCal, doc.units, du);
    const ay = M.convertLength(hudPt.y * scaleCal, doc.units, du);
    const uLabel = M.unitLabel(doc.units, du);

    if (pts.length > 0) {
      const lastP = pts[pts.length - 1];
      const d = M.distance(lastP, cursor);
      const ang = M.norm360Deg(lastP, cursor);
      text1 = `${fmt(d)} < ${ang.toFixed(1)}°`;
      text2 = `Specify next point or [Close/Undo]`;
    } else if (mod) {
      text2 = modPrompt();
      if (mod.stage === "second" && mod.base) {
        const d = M.distance(mod.base, cursor);
        const ang = M.norm360Deg(mod.base, cursor);
        if (mod.kind === "rotate") text1 = `${ang.toFixed(1)}°`;
        else if (mod.kind === "scale") {
          const refD = mod.ref ? Math.max(1e-9, M.distance(mod.ref, mod.base)) : 1;
          text1 = `×${(d / refD).toFixed(4)}`;
        } else text1 = `${fmt(d)} < ${ang.toFixed(1)}°`;
      } else if (mod.stage === "select") {
        text1 = `${sel.size} selected`;
      } else {
        text1 = `${ax.toFixed(4)}, ${ay.toFixed(4)} ${uLabel}`;
      }
    } else if (tool === "offset") {
      text2 = offsetPrompt();
      if (offStage === "dist2" && offPick) {
        text1 = `${fmt(M.distance(offPick, cursor))}`;
      } else {
        text1 = `${ax.toFixed(4)}, ${ay.toFixed(4)} ${uLabel}`;
      }
    } else {
      text1 = `${ax.toFixed(4)}, ${ay.toFixed(4)} ${uLabel}`;
      if (tool === "line") text2 = "Specify first point:";
      else if (tool === "circle") text2 = "Specify center point:";
      else if (tool === "rect") text2 = "Specify first corner:";
      else if (tool === "arc") text2 = "Specify start point:";
    }

    c.save();
    c.font = "11px system-ui, sans-serif";
    const w1 = c.measureText(text1).width;
    const w2 = text2 ? c.measureText(text2).width : 0;
    const totalW = Math.max(w1, w2) + 14;
    const totalH = text2 ? 34 : 20;

    c.fillStyle = "rgba(15, 23, 42, 0.85)";
    c.strokeStyle = "rgba(56, 189, 248, 0.5)";
    c.lineWidth = 1;
    c.beginPath();
    c.roundRect(cp.x + xOffset, cp.y + yOffset, totalW, totalH, 4);
    c.fill();
    c.stroke();

    c.fillStyle = "#38bdf8";
    c.fillText(text1, cp.x + xOffset + 7, cp.y + yOffset + 14);
    if (text2) {
      c.fillStyle = "#cbd5e1";
      c.fillText(domT(text2), cp.x + xOffset + 7, cp.y + yOffset + 28);
    }
    c.restore();
  }

  /** Paints Object Snap glyphs with tooltips */
  function paintSnapGlyph(c: CanvasRenderingContext2D, v: M.View, s: M.Snap): void {
    const p = M.worldToScreen(v, s.x, s.y);
    c.save();
    c.strokeStyle = "#22c55e";
    c.fillStyle = "#22c55e";
    c.lineWidth = 2;

    let snapLabel = "Snap";
    switch (s.kind) {
      case "endpoint":
        c.strokeRect(p.x - 5, p.y - 5, 10, 10);
        snapLabel = "Endpoint";
        break;
      case "midpoint":
        c.beginPath();
        c.moveTo(p.x - 6, p.y + 5);
        c.lineTo(p.x + 6, p.y + 5);
        c.lineTo(p.x, p.y - 6);
        c.closePath();
        c.stroke();
        snapLabel = "Midpoint";
        break;
      case "center":
        c.beginPath();
        c.arc(p.x, p.y, 6, 0, Math.PI * 2);
        c.stroke();
        snapLabel = "Center";
        break;
      case "quadrant":
        c.beginPath();
        c.moveTo(p.x, p.y - 6);
        c.lineTo(p.x + 6, p.y);
        c.lineTo(p.x, p.y + 6);
        c.lineTo(p.x - 6, p.y);
        c.closePath();
        c.stroke();
        snapLabel = "Quadrant";
        break;
      case "intersection":
        c.beginPath();
        c.moveTo(p.x - 5, p.y - 5);
        c.lineTo(p.x + 5, p.y + 5);
        c.moveTo(p.x + 5, p.y - 5);
        c.lineTo(p.x - 5, p.y + 5);
        c.stroke();
        snapLabel = "Intersection";
        break;
      default:
        // Nearest hourglass
        c.beginPath();
        c.moveTo(p.x - 4, p.y - 5);
        c.lineTo(p.x + 4, p.y + 5);
        c.lineTo(p.x - 4, p.y + 5);
        c.lineTo(p.x + 4, p.y - 5);
        c.closePath();
        c.stroke();
        snapLabel = "Nearest";
        break;
    }

    // Snap badge
    c.font = "10px system-ui, sans-serif";
    const bw = c.measureText(snapLabel).width + 8;
    c.fillStyle = "rgba(15, 23, 42, 0.85)";
    c.fillRect(p.x + 10, p.y - 16, bw, 16);
    c.strokeStyle = "#22c55e";
    c.lineWidth = 1;
    c.strokeRect(p.x + 10, p.y - 16, bw, 16);
    c.fillStyle = "#4ade80";
    c.fillText(snapLabel, p.x + 14, p.y - 4);

    c.restore();
  }

  function render(c: CanvasRenderingContext2D, v: M.View, withUi: boolean): void {
    setActiveBlocks(doc?.blocks);
    strokeBudget = 60000; // stroke-glyph budget per render (huge drawings fall back to normal fonts)
    hatchLinesLeft = M.HATCH_FRAME_LINES; // pattern-line budget per render, shared by every hatch
    c.save();
    c.fillStyle = BG[bg] || BG.drafting;
    c.fillRect(0, 0, v.w, v.h);
    if (!doc) {
      c.restore();
      return;
    }

    if (withUi && showGrid) paintGrid(c, v);
    c.lineWidth = lwtOn ? lw : 1;
    c.lineJoin = "round";

    paintEntities(c, v, ents, idx, visibleBox(v), true);

    if (cmp && layoutI < 0) {
      forceColor = "#22c55e";
      paintEntities(c, v, cmp.added, null, visibleBox(v), false);
      forceColor = null;
    }

    // Layout / Paper space viewports
    if (layoutI >= 0 && doc?.layouts?.[layoutI]) {
      for (const vp of doc.layouts[layoutI].viewports) {
        const r = M.viewportRect(vp),
          a = M.worldToScreen(v, r.minX, r.maxY),
          b = M.worldToScreen(v, r.maxX, r.minY),
          ctr = M.worldToScreen(v, vp.center.x, vp.center.y),
          sc = M.viewportScale(vp);
        c.save();
        c.beginPath();
        c.rect(a.x, a.y, b.x - a.x, b.y - a.y);
        c.clip();
        c.translate(ctr.x, ctr.y);
        c.rotate(((vp.twist ?? 0) * Math.PI) / 180);
        c.translate(-ctr.x, -ctr.y);
        const vv: M.View = {
          cx: vp.viewCenter.x,
          cy: vp.viewCenter.y,
          scale: v.scale * sc,
          w: ctr.x * 2,
          h: ctr.y * 2,
        };
        const rad = Math.hypot(vp.width, vp.height) / 2 / sc;
        // 2D-6: layers frozen in this viewport are hidden through it only.
        const vpFrozen = vp.frozenLayers?.length ? new Set(vp.frozenLayers) : undefined;
        paintEntities(
          c,
          vv,
          modelEnts,
          modelIdx,
          {
            minX: vp.viewCenter.x - rad,
            maxX: vp.viewCenter.x + rad,
            minY: vp.viewCenter.y - rad,
            maxY: vp.viewCenter.y + rad,
          },
          false,
          vpFrozen,
        );
        c.restore();
        c.save();
        c.strokeStyle = bg === "white" ? "rgba(0,0,0,.35)" : "rgba(255,255,255,.35)";
        c.lineWidth = 1;
        c.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
        c.restore();
      }
    }

    // External references (XATTACH): derived read-only geometry, never part of the host drawing database.
    if (xview.length) {
      c.save();
      c.setLineDash([]);
      c.lineWidth = lw;
      for (const x of xview) {
        c.strokeStyle = "#8aa0b8";
        c.fillStyle = "#8aa0b8";
        c.globalAlpha = 0.85;
        for (const e of x.entities) if (shown(e)) drawPlain(c, e, v);
      }
      c.restore();
    }

    // Selected entities highlight
    if (sel.size) {
      c.save();
      c.setLineDash([]);
      c.lineWidth = lw + 2;
      c.strokeStyle = "#38bdf8";
      c.fillStyle = "#38bdf8";
      for (const i of sel) if (ents[i] && visible(ents[i])) drawPlain(c, ents[i], v);
      c.restore();
    }

    // drawing workspace grips: blue squares on the selection, green under the cursor, red while dragging.
    if (withUi && (tool === "select" || tool === "box") && !mod && !pick && !gripDrag) {
      const drawGrip = (x: number, y: number, fill: string): void => {
        const s = M.worldToScreen(v, x, y);
        if (s.x < -8 || s.y < -8 || s.x > v.w + 8 || s.y > v.h + 8) return;
        c.fillStyle = fill;
        c.strokeStyle = "rgba(15,23,42,.9)";
        c.lineWidth = 1;
        c.beginPath();
        c.rect(s.x - 3.5, s.y - 3.5, 7, 7);
        c.fill();
        c.stroke();
      };
      if (sel.size <= 128) {
        c.save();
        c.setLineDash([]);
        let budget = 400;
        for (const i of sel) {
          const e = ents[i];
          if (!e || !pickable(e)) continue;
          const grips = M.entityGrips(e);
          for (let gi = 0; gi < grips.length && budget > 0; gi++, budget--) {
            const g = grips[gi];
            const hot = gripHover && gripHover.i === i && gripHover.gi === gi;
            drawGrip(g.x, g.y, hot ? "#22c55e" : "#3b82f6");
          }
          if (budget <= 0) break;
        }
        c.restore();
      }
      // A9: dynamic-block parameter grips — orange diamonds (green under the cursor).
      // Drawn for the selected INSERTs and, in a BEDIT session, for the edited block.
      const dynG = dynGrips();
      if (dynG.length) {
        c.save();
        c.setLineDash([]);
        for (const g of dynG) {
          const s = M.worldToScreen(v, g.at.x, g.at.y);
          if (s.x < -8 || s.y < -8 || s.x > v.w + 8 || s.y > v.h + 8) continue;
          const hot =
            dynGripHover &&
            dynGripHover.scope === g.scope &&
            dynGripHover.i === g.i &&
            dynGripHover.param.id === g.param.id;
          c.fillStyle = hot ? "#22c55e" : "#f97316";
          c.strokeStyle = "rgba(15,23,42,.9)";
          c.lineWidth = 1;
          c.beginPath();
          c.moveTo(s.x, s.y - 5);
          c.lineTo(s.x + 5, s.y);
          c.lineTo(s.x, s.y + 5);
          c.lineTo(s.x - 5, s.y);
          c.closePath();
          c.fill();
          c.stroke();
        }
        c.restore();
      }
    }

    // LENGTHEN dynamic stretch preview (dashed yellow, same language as the modify ghost)
    if (withUi && pick && pick.kind === "lengthen" && pick.ghost) {
      c.save();
      c.setLineDash([6, 4]);
      c.lineWidth = lw + 1;
      c.strokeStyle = "#facc15";
      drawPlain(c, pick.ghost, v);
      c.restore();
    }

    // MLEADER preview: arrow point → cursor while waiting for the landing end
    if (withUi && pick && pick.kind === "mleader" && pick.stage === "landing" && pick.p1 && cursor) {
      const a = M.worldToScreen(v, pick.p1.x, pick.p1.y);
      const b2 = M.worldToScreen(v, cursor.x, cursor.y);
      c.save();
      c.strokeStyle = "rgba(250,204,21,.8)";
      c.setLineDash([4, 4]);
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b2.x, b2.y);
      c.stroke();
      c.restore();
    }

    // Modify ghost preview (MOVE / COPY / ROTATE / MIRROR / SCALE) — drawing workspace drag style
    if (modGhost && modGhost.length) {
      c.save();
      c.setLineDash([6, 4]);
      c.lineWidth = lw + 1;
      c.strokeStyle = "#facc15";
      c.fillStyle = "#facc15";
      c.globalAlpha = 0.85;
      for (const e of modGhost) drawPlain(c, e, v);
      c.restore();
    }

    // Reference tracking lines (OTRACK) — axes through chain points + snap marker
    if (withUi && otrackOn && pts.length >= 1 && (tool === "line" || tool === "poly" || tool === "mline")) {
      const span = Math.max(view.w, view.h) / Math.max(view.scale, 1e-9) * 2;
      c.save();
      c.setLineDash([6, 5]);
      c.lineWidth = 1;
      c.strokeStyle = "rgba(56,189,248,0.55)";
      for (const o of pts) {
        const s = M.worldToScreen(v, o.x, o.y);
        c.beginPath();
        c.moveTo(s.x - 4000, s.y);
        c.lineTo(s.x + 4000, s.y);
        c.moveTo(s.x, s.y - 4000);
        c.lineTo(s.x, s.y + 4000);
        c.stroke();
      }
      if (refTrackSnap) {
        const s = M.worldToScreen(v, refTrackSnap.x, refTrackSnap.y);
        c.setLineDash([]);
        c.strokeStyle = "#fbbf24";
        c.fillStyle = "#fbbf24";
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(s.x, s.y, 5, 0, Math.PI * 2);
        c.stroke();
        c.beginPath();
        c.moveTo(s.x - 8, s.y);
        c.lineTo(s.x + 8, s.y);
        c.moveTo(s.x, s.y - 8);
        c.lineTo(s.x, s.y + 8);
        c.stroke();
      }
      c.restore();
    }

    // Modify guide lines: displacement (base→cursor) or mirror axis
    if (withUi && mod && mod.base && mod.stage === "second" && cursor) {
      const a = M.worldToScreen(v, mod.base.x, mod.base.y);
      const b2 = M.worldToScreen(v, cursor.x, cursor.y);
      c.save();
      c.strokeStyle = mod.kind === "mirror" ? "#a78bfa" : "rgba(250,204,21,.7)";
      c.setLineDash(mod.kind === "mirror" ? [8, 5] : [4, 4]);
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b2.x, b2.y);
      c.stroke();
      if (mod.kind === "mirror") {
        // Extend the mirror axis across the viewport
        const dx = b2.x - a.x,
          dy = b2.y - a.y;
        const L = Math.hypot(v.w, v.h);
        const len = Math.hypot(dx, dy) || 1;
        c.beginPath();
        c.moveTo(b2.x + (dx / len) * L, b2.y + (dy / len) * L);
        c.lineTo(b2.x - (dx / len) * L, b2.y - (dy / len) * L);
        c.stroke();
      }
      c.restore();
    }

    // Markups (redlines, dimensions, clouds, leaders)
    c.save();
    c.strokeStyle = "#ef4444";
    c.fillStyle = "#ef4444";
    c.lineWidth = 2;
    c.font = "14px sans-serif";
    for (const m of markups) {
      if (m.kind === "line") {
        c.beginPath();
        m.pts.forEach((q, i) => {
          const p = M.worldToScreen(v, q.x, q.y);
          i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y);
        });
        c.stroke();
      } else if (m.kind === "dim" && m.pts.length >= 2) {
        const a = M.worldToScreen(v, m.pts[0].x, m.pts[0].y);
        const b = M.worldToScreen(v, m.pts[1].x, m.pts[1].y);
        c.strokeStyle = "#38bdf8";
        c.fillStyle = "#38bdf8";
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.lineTo(b.x, b.y);
        c.stroke();
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        for (const p of [a, b]) {
          c.beginPath();
          c.moveTo(p.x + Math.cos(ang + Math.PI / 2) * 6, p.y + Math.sin(ang + Math.PI / 2) * 6);
          c.lineTo(p.x + Math.cos(ang - Math.PI / 2) * 6, p.y + Math.sin(ang - Math.PI / 2) * 6);
          c.stroke();
        }
        const mx = (a.x + b.x) / 2,
          my = (a.y + b.y) / 2;
        c.font = "bold 12px system-ui,sans-serif";
        c.fillText(m.text ?? "", mx + 4, my - 4);
        c.strokeStyle = "#ef4444";
        c.fillStyle = "#ef4444";
      } else if (m.kind === "cloud" && m.pts.length >= 2) {
        c.strokeStyle = "#f97316";
        c.lineWidth = 2;
        c.beginPath();
        m.pts.forEach((q, i) => {
          const p = M.worldToScreen(v, q.x, q.y);
          i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y);
        });
        c.stroke();
        c.strokeStyle = "#ef4444";
        c.fillStyle = "#ef4444";
      } else if (m.kind === "leader" && m.pts.length >= 2) {
        const a = M.worldToScreen(v, m.pts[0].x, m.pts[0].y);
        const b = M.worldToScreen(v, m.pts[1].x, m.pts[1].y);
        c.strokeStyle = "#a78bfa";
        c.fillStyle = "#a78bfa";
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.lineTo(b.x, b.y);
        c.stroke();
        const ang = Math.atan2(a.y - b.y, a.x - b.x);
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.lineTo(a.x - 10 * Math.cos(ang - 0.4), a.y - 10 * Math.sin(ang - 0.4));
        c.lineTo(a.x - 10 * Math.cos(ang + 0.4), a.y - 10 * Math.sin(ang + 0.4));
        c.closePath();
        c.fill();
        c.font = "12px system-ui,sans-serif";
        c.fillText(m.text ?? "", b.x + 4, b.y - 4);
        c.strokeStyle = "#ef4444";
        c.fillStyle = "#ef4444";
      } else if (m.kind === "dimang" && m.pts.length >= 3) {
        // Angular dimension: vertex + two ray points (drawing workspace DIMANGULAR 3-point flow)
        const v0 = M.worldToScreen(v, m.pts[0].x, m.pts[0].y);
        const a = M.worldToScreen(v, m.pts[1].x, m.pts[1].y);
        const b = M.worldToScreen(v, m.pts[2].x, m.pts[2].y);
        const a1 = Math.atan2(a.y - v0.y, a.x - v0.x);
        const a2 = Math.atan2(b.y - v0.y, b.x - v0.x);
        const r = Math.min(46, Math.max(22, Math.min(Math.hypot(a.x - v0.x, a.y - v0.y), Math.hypot(b.x - v0.x, b.y - v0.y)) * 0.7));
        c.strokeStyle = "#38bdf8";
        c.fillStyle = "#38bdf8";
        for (const ang of [a1, a2]) {
          c.beginPath();
          c.moveTo(v0.x, v0.y);
          c.lineTo(v0.x + Math.cos(ang) * (r + 10), v0.y + Math.sin(ang) * (r + 10));
          c.stroke();
        }
        let da = a2 - a1;
        while (da <= -Math.PI) da += 2 * Math.PI;
        while (da > Math.PI) da -= 2 * Math.PI;
        c.beginPath();
        c.arc(v0.x, v0.y, r, a1, a1 + da, da < 0);
        c.stroke();
        const mid = a1 + da / 2;
        c.font = "bold 12px system-ui,sans-serif";
        c.fillText(m.text ?? "", v0.x + Math.cos(mid) * (r + 14) - 6, v0.y + Math.sin(mid) * (r + 14) + 4);
        c.strokeStyle = "#ef4444";
        c.fillStyle = "#ef4444";
      } else if (m.kind === "dimarc" && m.pts.length >= 3) {
        // Arc-length dimension: runs along the picked arc, label = arc length
        const c0 = M.worldToScreen(v, m.pts[0].x, m.pts[0].y);
        const s = M.worldToScreen(v, m.pts[1].x, m.pts[1].y);
        const e = M.worldToScreen(v, m.pts[2].x, m.pts[2].y);
        const r = Math.hypot(s.x - c0.x, s.y - c0.y);
        const a1 = Math.atan2(s.y - c0.y, s.x - c0.x);
        const a2 = Math.atan2(e.y - c0.y, e.x - c0.x);
        c.strokeStyle = "#38bdf8";
        c.fillStyle = "#38bdf8";
        c.beginPath();
        c.arc(c0.x, c0.y, r, a1, a2);
        c.stroke();
        const mid = (a1 + a2) / 2;
        c.font = "bold 12px system-ui,sans-serif";
        c.fillText(m.text ?? "", c0.x + Math.cos(mid) * (r + 12) - 6, c0.y + Math.sin(mid) * (r + 12) + 4);
        c.strokeStyle = "#ef4444";
        c.fillStyle = "#ef4444";
      } else if (m.kind === "dimdia" && m.pts.length >= 2) {
        // Diameter dimension: full diameter line through the center + Ø label
        const c0 = M.worldToScreen(v, m.pts[0].x, m.pts[0].y);
        const e1 = M.worldToScreen(v, m.pts[1].x, m.pts[1].y);
        const ex = e1.x - c0.x,
          ey = e1.y - c0.y;
        const len = Math.hypot(ex, ey) || 1;
        const e2 = { x: c0.x - ex, y: c0.y - ey };
        c.strokeStyle = "#38bdf8";
        c.fillStyle = "#38bdf8";
        c.beginPath();
        c.moveTo(e2.x, e2.y);
        c.lineTo(e1.x, e1.y);
        c.stroke();
        for (const p of [e1, e2]) {
          c.beginPath();
          c.arc(p.x, p.y, 2.4, 0, 7);
          c.fill();
        }
        c.font = "bold 12px system-ui,sans-serif";
        c.fillText(m.text ?? "", e1.x + 6, e1.y - 4);
        c.strokeStyle = "#ef4444";
        c.fillStyle = "#ef4444";
      } else if (m.kind === "dimrad" && m.pts.length >= 2) {
        // Radius dimension: centre → picked edge line with the R label at the edge
        const c0 = M.worldToScreen(v, m.pts[0].x, m.pts[0].y);
        const e1 = M.worldToScreen(v, m.pts[1].x, m.pts[1].y);
        c.strokeStyle = "#38bdf8";
        c.fillStyle = "#38bdf8";
        c.beginPath();
        c.moveTo(c0.x, c0.y);
        c.lineTo(e1.x, e1.y);
        c.stroke();
        for (const q of [c0, e1]) {
          c.beginPath();
          c.arc(q.x, q.y, 2.4, 0, 7);
          c.fill();
        }
        c.font = "bold 12px system-ui,sans-serif";
        c.fillText(m.text ?? "", e1.x + 6, e1.y - 4);
        c.strokeStyle = "#ef4444";
        c.fillStyle = "#ef4444";
      } else if (m.kind === "dimcenter" && m.pts.length >= 1) {
        // Center mark: cross at the circle / arc center
        const c0 = M.worldToScreen(v, m.pts[0].x, m.pts[0].y);
        c.strokeStyle = "#38bdf8";
        c.lineWidth = 1.4;
        c.beginPath();
        c.moveTo(c0.x - 9, c0.y);
        c.lineTo(c0.x + 9, c0.y);
        c.moveTo(c0.x, c0.y - 9);
        c.lineTo(c0.x, c0.y + 9);
        c.stroke();
        c.strokeStyle = "#ef4444";
        c.lineWidth = 2;
      } else if (m.kind === "stamp") {
        const p = M.worldToScreen(v, m.pts[0].x, m.pts[0].y);
        c.font = "bold 13px system-ui,sans-serif";
        c.fillStyle = "#fbbf24";
        const tw = c.measureText(m.text ?? "").width;
        c.fillStyle = "rgba(0,0,0,0.55)";
        c.fillRect(p.x - 4, p.y - 14, tw + 8, 18);
        c.fillStyle = "#fbbf24";
        c.fillText(m.text ?? "", p.x, p.y);
        c.strokeStyle = "#ef4444";
        c.fillStyle = "#ef4444";
      } else {
        const p = M.worldToScreen(v, m.pts[0].x, m.pts[0].y);
        c.fillText(m.text ?? "", p.x, p.y);
        c.beginPath();
        c.arc(p.x, p.y, 3, 0, 7);
        c.fill();
      }
    }
    c.restore();

    if (withUi) {
      c.save();
      c.lineWidth = 1.5;
      c.strokeStyle = "#facc15";
      c.fillStyle = "#facc15";
      c.font = "12px sans-serif";
      for (const d of drawn) {
        // A7: a committed polyline's measure trace tessellates its arcs
        // instead of drawing their chords.
        paintMeasure(
          c, v, d.kind,
          d.bulges?.some((b) => b)
            ? Poly.displayPoints({ type: "LWPOLYLINE", layer: currentLayer, points: d.pts, bulges: d.bulges, closed: !!d.closed } as Poly.PolylineEntity)
            : d.pts,
          d.label,
        );
      }
      // A7: the in-progress PLINE preview tessellates arc segments (and
      // the pending arc through its second point) so what is drawn is
      // what the committed polyline will be — not the chord.
      if (pts.length) paintMeasure(c, v, tool, tool === "poly" ? polyPreviewPoints(cursor) : cursor ? [...pts, cursor] : pts);
      c.restore();

      // Text search highlights
      for (const h of hits) {
        const p = M.worldToScreen(v, h.x, h.y);
        c.strokeStyle = "#f97316";
        c.lineWidth = 2;
        c.strokeRect(p.x - 6, p.y - 6, 12, 12);
      }

      // Parametric constraint overlay: FIX padlocks (CONSTRAINTBAR toggles)
      if (conBarOn && fixedEnts.size) {
        c.save();
        c.strokeStyle = "#38bdf8";
        c.fillStyle = "#38bdf8";
        c.lineWidth = 1.5;
        for (const fe of fixedEnts) {
          const anchor = P.anchorPoint(fe);
          if (!anchor) continue;
          const p = M.worldToScreen(v, anchor.x, anchor.y);
          c.beginPath();
          c.arc(p.x, p.y, 4, 0, Math.PI * 2);
          c.stroke();
          c.fillRect(p.x - 1.5, p.y - 9, 3, 5); // padlock shank
        }
        c.restore();
      }

      // Object Snap glyph
      if (hover && snapOn) {
        paintSnapGlyph(c, v, hover);
      }

      // Scale bar
      paintScaleBar(c, v);

      // drawing workspace UCS Icon
      paintUcsIcon(c, v);

      // drawing workspace Infinite Crosshairs & Pickbox
      paintDrawingCrosshairs(c, v);

      // Dynamic Input HUD (F12)
      paintDynamicInput(c, v);

      // drawing workspace Window (Blue solid) vs Crossing (Green dashed) selection rects
      if (rband) {
        const x = rband.a.x,
          y = rband.a.y,
          w = rband.b.x - x,
          h = rband.b.y - y,
          win = w >= 0;
        c.save();
        c.globalAlpha = 0.15;
        c.fillStyle = win ? "#0284c7" : "#16a34a"; // Blue Window vs Green Crossing
        c.fillRect(x, y, w, h);
        c.globalAlpha = 1;
        c.strokeStyle = win ? "#38bdf8" : "#22c55e";
        c.lineWidth = 1;
        c.setLineDash(win ? [] : [5, 4]);
        c.strokeRect(x, y, w, h);
        c.restore();
      }

      if (winStart && winNow) {
        c.strokeStyle = "#38bdf8";
        c.setLineDash([5, 4]);
        c.strokeRect(winStart.x, winStart.y, winNow.x - winStart.x, winNow.y - winStart.y);
      }
    }

    c.restore();
  }

  function paintScaleBar(c: CanvasRenderingContext2D, v: M.View): void {
    if (!doc) return;
    const sb = M.niceScaleBar(v.scale),
      x = 110,
      y = v.h - 18;
    c.save();
    c.strokeStyle = bg === "white" ? "#111" : "#eee";
    c.fillStyle = c.strokeStyle;
    c.lineWidth = 2;
    c.font = "11px sans-serif";
    c.beginPath();
    c.moveTo(x, y - 5);
    c.lineTo(x, y);
    c.lineTo(x + sb.px, y);
    c.lineTo(x + sb.px, y - 5);
    c.stroke();
    c.fillText(
      `${+M.convertLength(sb.length, doc.units, du).toFixed(3)} ${M.unitLabel(doc.units, du)}`,
      x,
      y - 8,
    );
    c.restore();
  }

  function paintMeasure(
    c: CanvasRenderingContext2D,
    v: M.View,
    kind: Tool,
    p: M.Pt[],
    shownLabel?: string,
  ): void {
    if (!p.length) return;
    const S = p.map((q) => M.worldToScreen(v, q.x, q.y));
    if (kind === "cloud" && S.length >= 2) {
      // Preview the same scalloped boundary that will be committed on finish.
      const preview = M.revisionCloudPoints(p).map((q) => M.worldToScreen(v, q.x, q.y));
      c.beginPath();
      preview.forEach((q, i) => (i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y)));
      c.stroke();
      for (const q of S) c.fillRect(q.x - 2.5, q.y - 2.5, 5, 5);
      return;
    }
    c.beginPath();
    S.forEach((q, i) => (i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y)));

    if (kind === "area" && S.length > 2) {
      c.closePath();
      c.globalAlpha = 0.18;
      c.fill();
      c.globalAlpha = 1;
    } else if (kind === "circle" && S.length >= 2) {
      const rad = Math.hypot(S[1].x - S[0].x, S[1].y - S[0].y);
      c.beginPath();
      c.arc(S[0].x, S[0].y, rad, 0, Math.PI * 2);
    } else if (kind === "rect" && S.length >= 2) {
      const x0 = Math.min(S[0].x, S[1].x);
      const y0 = Math.min(S[0].y, S[1].y);
      const rw = Math.abs(S[1].x - S[0].x);
      const rh = Math.abs(S[1].y - S[0].y);
      c.beginPath();
      c.rect(x0, y0, rw, rh);
    }

    c.stroke();
    for (const q of S) c.fillRect(q.x - 2.5, q.y - 2.5, 5, 5);

    let label = "";
    const last = S[S.length - 1];
    // A dimension command passes the text its entities already carry, so the
    // overlay and the dimension can never show two different numbers for the
    // same pair of picks. DIST has no dimension text, so it measures.
    if (kind === "dist" && shownLabel) label = shownLabel;
    else if (kind === "dist" && p.length >= 2) label = fmt(M.distance(p[0], p[1]));
    else if (kind === "poly" && p.length >= 2) label = fmt(M.pathLength(p));
    else if (kind === "area" && p.length >= 3)
      label = fmt(M.polygonArea(p), 2);
    else if (kind === "radius" && p.length >= 2)
      label = fmt(M.distance(p[0], p[1]));
    else if (kind === "angle" && p.length >= 3)
      label = M.angleAt(p[1], p[0], p[2]).toFixed(2) + "°";

    if (label) {
      c.fillStyle = "#facc15";
      c.fillText(label, last.x + 8, last.y - 8);
    }
  }

  function draw() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const d = dpr();
      g.setTransform(d, 0, 0, d, 0, 0);
      render(g, view, true);
    });
  }

  /* ── Viewport Operations ── */
  const pushView = () => {
    history.push({ ...view });
    if (history.length > 50) history.shift();
  };

  function openCadOptionsDialog(): void {
    const existing = document.getElementById("obs-cad-options");
    if (existing) existing.remove();
    const overlay = document.createElement("div");
    overlay.id = "obs-cad-options";
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:100070;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;font:12.5px system-ui,sans-serif";
    const card = document.createElement("div");
    card.style.cssText =
      "width:min(420px,94vw);background:#161922;border:1px solid #2a2e3a;border-radius:12px;padding:14px 16px;color:#e8eaf0";
    const row = (key: string, label: string, on: boolean) =>
      `<label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" data-o="${key}" ${on ? "checked" : ""}/> ${label}</label>`;
    card.innerHTML =
      `<div style="font-weight:700;margin-bottom:10px">OPTIONS — Drawing preferences</div>` +
      row("grid", "GRID (F7)", showGrid) +
      row("gridsnap", "SNAP — grid (F9)", gridSnapOn) +
      row("osnap", "OSNAP — object (F3)", snapOn) +
      row("ortho", "ORTHO (F8)", orthoOn) +
      row("polar", "POLAR (F10)", polarOn) +
      row("dyn", "Dynamic Input (F12)", dynOn) +
      row("lwt", "Lineweight display", lwtOn) +
      `<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">` +
      `<button type="button" data-x style="padding:6px 12px;border-radius:6px;border:1px solid #3a3f4d;background:#2a2e3a;color:#e8eaf0;cursor:pointer">Close</button></div>`;
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    const apply = () => {
      const g = (id: string) => card.querySelector(`input[data-o="${id}"]`) as HTMLInputElement | null;
      if (g("grid")) showGrid = g("grid")!.checked;
      if (g("gridsnap")) gridSnapOn = g("gridsnap")!.checked;
      if (g("osnap")) snapOn = g("osnap")!.checked;
      if (g("ortho")) orthoOn = g("ortho")!.checked;
      if (g("polar")) polarOn = g("polar")!.checked;
      if (g("dyn")) dynOn = g("dyn")!.checked;
      if (g("lwt")) lwtOn = g("lwt")!.checked;
      updateStatus();
      draw();
      scheduleSessionSave();
    };
    card.querySelectorAll("input").forEach((el) => el.addEventListener("change", apply));
    card.querySelector("[data-x]")?.addEventListener("click", () => overlay.remove());
    overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.remove(); });
    logCmd("OPTIONS opened — changes apply immediately.");
  }

  async function attachXrefInteractive(): Promise<void> {
    if (!doc) { logCmd("XREF: open a drawing first."); return; }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".dwg,.dxf";
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        status(`Attaching XREF ${f.name}…`);
        const r = await readCadFile(f, { requireComplete: true });
        const base = f.name.replace(/\.(dwg|dxf)$/i, "").replace(/[^\w.-]+/g, "_") || "xref";
        const { layers, entities } = AcadParity.prefixXrefLayers(r.doc.layers, r.doc.entities, base);
        for (const l of layers) {
          if (!doc!.layers.some((x) => x.name === l.name)) doc!.layers.push(l);
        }
        modelEnts = modelEnts.concat(entities);
        doc!.entities = modelEnts;
        let b: M.BBox | null = null;
        for (const e of modelEnts) {
          const eb = M.entityBBox(e);
          if (Number.isFinite(eb.minX + eb.maxX + eb.minY + eb.maxY)) b = M.unionBBox(b, eb);
        }
        modelBounds = b ?? modelBounds;
        modelIdx = M.buildIndex(modelEnts, modelBounds!);
        if (layoutI < 0) { ents = modelEnts; idx = modelIdx; bounds = modelBounds; }
        xrefs.push({ name: base, fileName: f.name, layerPrefix: `XREF_${base}|`, entityCount: entities.length, attachedAt: Date.now() });
        xrefManager.add(base, f.name);
        try {
          const ab = await f.arrayBuffer();
          await AcadAdv.xrefCachePut(base, ab, { path: f.name });
          logCmd(`XREF cache stored for nested reload (${(ab.byteLength / 1024).toFixed(0)} KB).`);
        } catch (err) { console.warn("[xref-cache]", err); }
        buildLayers();
        draw();
        markDirty();
        AcadParity.touchClock(drawingClock);
        logCmd(`XREF: attached "${base}" · ${entities.length} entities on XREF_${base}|*`);
        status("");
      } catch (err) {
        logCmd(`XREF failed: ${err instanceof Error ? err.message : String(err)}`);
        status("");
      }
    };
    input.click();
  }

  function detachXref(xrefName: string): void {
    if (!doc) return;
    const prefix = `XREF_${xrefName}|`;
    const before = modelEnts.length;
    modelEnts = modelEnts.filter((e) => !String(e.layer).startsWith(prefix));
    doc.entities = modelEnts;
    doc.layers = doc.layers.filter((l) => !l.name.startsWith(prefix));
    const ix = xrefs.findIndex((x) => x.name === xrefName);
    if (ix >= 0) xrefs.splice(ix, 1);
    void AcadAdv.xrefCacheDelete(xrefName);
    xrefManager.detach(xrefName);
    if (modelBounds) modelIdx = M.buildIndex(modelEnts, modelBounds);
    if (layoutI < 0) { ents = modelEnts; idx = modelIdx; }
    buildLayers();
    draw();
    markDirty();
    logCmd(`XDETACH: removed "${xrefName}" (${before - modelEnts.length} entities).`);
  }


  function closedPolyPoints(e: DxfEntity): PolyBool.Pt[] | null {
    if (!AcadParity.isClosedPoly(e) || e.type !== "LWPOLYLINE") return null;
    return e.points.map((p) => ({ x: p.x, y: p.y }));
  }

  function solidBooleanSelected(op: "union" | "intersect" | "subtract"): void {
    const idxs = [...sel];
    if (idxs.length < 2) { logCmd("SOLID boolean: select two extruded closed polylines."); return; }
    const a = ents[idxs[0]], b = ents[idxs[1]];
    const pa = closedPolyPoints(a), pb = closedPolyPoints(b);
    const ha = Number((a as any)?.meta?.extrudeHeight) || 0;
    const hb = Number((b as any)?.meta?.extrudeHeight) || 0;
    if (!pa || !pb || ha <= 0 || hb <= 0) {
      logCmd("SOLID boolean: both must be closed polylines with extrude height (BOX/EXTRUDE).");
      return;
    }
    let res: PolyBool.SolidFootprint | null;
    try {
      res = PolyBool.booleanSolid({ ring: pa, height: ha }, { ring: pb, height: hb }, op);
    } catch (e) {
      // Degenerate input fails closed (tolerance policy §4) — report it
      // instead of silently producing nothing.
      logCmd(`SOLID boolean: ${(e as Error).message}`);
      return;
    }
    if (!res) { logCmd("SOLID boolean: empty result (operands do not overlap)."); return; }
    const poly: DxfEntity = {
      type: "LWPOLYLINE",
      layer: currentLayer,
      ...newObjectProps(),
      points: res.ring.map((p) => ({ x: p.x, y: p.y })),
      closed: true,
      meta: { solid: true, extrudeHeight: res.height, solidKind: "boolean" },
    } as DxfEntity;
    addEntities([poly]);
    const mesh = PolyBool.extrudeMesh(res.ring, res.height);
    solidMeshes.push({ id: `sbool_${Date.now()}`, ...mesh, height: res.height });
    logCmd(`SOLID${op.toUpperCase()}: height=${res.height}, volume≈${PolyBool.solidVolume(res).toFixed(2)}`);
  }

  function booleanTwoSelected(op: "union" | "intersect" | "subtract"): void {
    const idxs = [...sel];
    if (idxs.length < 2) {
      logCmd(`${op.toUpperCase()}: select two closed polylines.`);
      return;
    }
    const a = ents[idxs[0]], b = ents[idxs[1]];
    const pa = closedPolyPoints(a), pb = closedPolyPoints(b);
    if (!pa || !pb) {
      logCmd(`${op.toUpperCase()}: both objects must be closed LWPOLYLINE regions.`);
      return;
    }
    let result: PolyBool.Pt[];
    try {
      result = PolyBool.booleanPoly(pa, pb, op);
    } catch (e) {
      // Degenerate input fails closed (tolerance policy §4) — report it
      // instead of silently producing nothing.
      logCmd(`${op.toUpperCase()}: ${(e as Error).message}`);
      return;
    }
    if (result.length < 3) {
      logCmd(`${op.toUpperCase()}: empty result (operands do not overlap).`);
      return;
    }
    const poly: DxfEntity = {
      type: "LWPOLYLINE",
      layer: currentLayer,
      ...newObjectProps(),
      points: result.map((p) => ({ x: p.x, y: p.y })),
      closed: true,
    } as DxfEntity;
    addEntities([poly]);
    logCmd(`${op.toUpperCase()}: created region (${result.length} vertices).`);
  }

  function openXrefManagerDialog(): void {
    const existing = document.getElementById("obs-xref-man");
    if (existing) existing.remove();
    const overlay = document.createElement("div");
    overlay.id = "obs-xref-man";
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:100080;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;font:12.5px system-ui,sans-serif";
    const card = document.createElement("div");
    card.style.cssText =
      "width:min(520px,94vw);max-height:80vh;overflow:auto;background:#161922;border:1px solid #2a2e3a;border-radius:12px;padding:14px 16px;color:#e8eaf0";
    const rows = xrefManager.list();
    card.innerHTML =
      `<div style="font-weight:700;margin-bottom:8px">XREF Manager</div>` +
      `<div style="opacity:.7;margin-bottom:10px">Nested path registry + detach. Attach via XREF.</div>` +
      (rows.length
        ? `<table style="width:100%;border-collapse:collapse;font-size:12px">` +
          `<tr style="text-align:start;opacity:.65"><th>Name</th><th>Path</th><th>Parent</th><th></th></tr>` +
          rows
            .map(
              (n) =>
                `<tr style="border-top:1px solid #2a2e3a"><td style="padding:6px 4px">${n.name}</td><td style="padding:6px 4px;opacity:.85">${n.path}</td><td style="padding:6px 4px">${n.parent || "—"}</td>` +
                `<td style="padding:6px 4px"><button type="button" data-detach="${n.name}" style="padding:3px 8px;border-radius:4px;border:1px solid #3a3f4d;background:#2a2e3a;color:#e8eaf0;cursor:pointer">Detach</button></td></tr>`,
            )
            .join("") +
          `</table>`
        : `<div style="opacity:.7">No XREFs loaded.</div>`) +
      `<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">` +
      `<button type="button" data-attach style="padding:6px 12px;border-radius:6px;border:1px solid #38bdf8;background:#0284c7;color:#fff;cursor:pointer">Attach…</button>` +
      `<button type="button" data-x style="padding:6px 12px;border-radius:6px;border:1px solid #3a3f4d;background:#2a2e3a;color:#e8eaf0;cursor:pointer">Close</button></div>`;
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    card.querySelector("[data-x]")?.addEventListener("click", () => overlay.remove());
    card.querySelector("[data-attach]")?.addEventListener("click", () => {
      overlay.remove();
      void attachXrefInteractive();
    });
    card.querySelectorAll("[data-detach]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const name = (btn as HTMLElement).getAttribute("data-detach")!;
        const removed = xrefManager.detach(name);
        for (const n of removed) detachXref(n);
        overlay.remove();
        openXrefManagerDialog();
      });
    });
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) overlay.remove();
    });
  }

  /**
   * The ViewCube Home button: the view the drawing opened on.
   *
   * Home used to fit everything drawn, which on a georeferenced file is a box
   * millions of units wide - the drawing came back as a speck and the only way
   * to find it again was wheel-zooming blindly. Home now fits what the open
   * fits (openFitBounds: the view the drawing opened on), and Zoom Extents
   * (_ZOOM _EXTENTS) stays the command that shows everything, far cluster
   * included.
   */
  function homeView() {
    const target = openFitBounds ?? bounds;
    if (!target && !openedView) return;
    pushView();
    // Home returns to the view the drawing opened on: the exact view, not a
    // re-fit of the same box. Re-fitting loses the rotation (his corridor came
    // up diagonal) and, since the open fits the geometry in view space, it also
    // lands at a different scale than the frame the user started from.
    if (openedView) {
      uprightRot = openedView.rot ?? 0;
      view = { ...openedView, w: view.w, h: view.h };
    } else {
      uprightRot = view.rot ?? uprightRot ?? 0;
      view = M.fitView(target!, view.w, view.h, 0.06, uprightRot);
    }
    draw();
    updateStatus();
    logCmd("ViewCube: Home — the view the drawing opened on");
    scheduleSessionSave();
  }

  /** The boxes of every entity, for a fit measured in the frame the user sees. */
  function entityBoxes(): M.BBox[] {
    // Primitive boxes, not one box per reference: the ZOOM EXTENTS trim counts
    // its sample, so a reference must not collapse a whole wing into one entry.
    return M.primitiveBoxes(modelEnts);
  }

  /**
   * Fit the view to the drawing's extents, without logging a command. Returns
   * null when there is nothing to fit, otherwise whether the trimmed fit (the
   * one that ignores geometry far outside the drawing) applied.
   */
  function fitExtents(): boolean | null {
    if (!bounds) return null;
    pushView();
    // Zoom Extents keeps the view the user is looking through, rotation included.
    uprightRot = view.rot ?? uprightRot ?? 0;
    // Extents means "show me the drawing", and on a georeferenced file the raw
    // content box also holds something a million feet out: fitted that way his
    // file lands at a 1,000,000 ft scale bar and the drawing is a speck. Fit the
    // geometry in view space and trim the outliers, the same way the open does.
    // Paper space has no such problem - a layout's bounds are the sheet - and
    // fitting the model's geometry there would put the sheet off screen, so the
    // sheet keeps the plain fit.
    const boxes = layoutI < 0 ? entityBoxes() : [];
    const fitted = boxes.length ? M.fitViewToGeometry?.(boxes, view.w, view.h, 0.06, uprightRot, null, true) : null;
    view = fitted ?? M.fitView(bounds, view.w, view.h, 0.06, uprightRot);
    draw();
    updateStatus();
    return !!fitted;
  }

  function zoomExtents() {
    const fitted = fitExtents();
    if (fitted === null) return;
    logCmd(fitted
      ? "Command: _ZOOM _EXTENTS — fitted the drawing, ignoring geometry far outside it (ZOOM ALL shows the raw box)"
      : "Command: _ZOOM _EXTENTS");
    scheduleSessionSave();
  }

  /** ZOOM ALL: everything drawn, outliers included - the untrimmed box. */
  function zoomAll() {
    if (!bounds) return;
    pushView();
    // The untrimmed box is the whole drawing, so the view rotation still applies.
    uprightRot = view.rot ?? uprightRot ?? 0;
    view = M.fitView(bounds, view.w, view.h, 0.06, uprightRot);
    draw();
    updateStatus();
    logCmd("Command: _ZOOM _ALL — everything drawn, including geometry far outside the drawing");
    scheduleSessionSave();
  }

  /** Physically rotate active entities so long edges align with world axes (PLAN). */
  function straightenDrawing(): void {
    if (!doc || !ents.length) {
      logCmd("PLAN: nothing to straighten.");
      return;
    }
    const ang = M.estimatePrincipalAngle(ents);
    if (!ang || Math.abs(ang) < 0.5) {
      uprightRot = 0;
      zoomExtents();
      logCmd("PLAN: drawing is already axis-aligned.");
      return;
    }
    let cx = 0, cy = 0, n = 0;
    for (const e of ents) {
      const eb = M.entityBBox(e);
      if (!Number.isFinite(eb.minX + eb.maxX + eb.minY + eb.maxY)) continue;
      cx += (eb.minX + eb.maxX) * 0.5;
      cy += (eb.minY + eb.maxY) * 0.5;
      n++;
    }
    if (!n) return;
    cx /= n;
    cy /= n;
    const before = ents.slice();
    const after = ents.map((e) => X.rotateEnt(e, cx, cy, ang));
    if (layoutI < 0) {
      modelEnts = after;
      doc.entities = after;
    } else if (doc.layouts?.[layoutI]) {
      doc.layouts[layoutI].entities = after;
    }
    ents = after;
    uprightRot = 0;
    let b: M.BBox | null = null;
    for (const e of ents) {
      const eb = M.entityBBox(e);
      if (Number.isFinite(eb.minX + eb.maxX + eb.minY + eb.maxY)) b = M.unionBBox(b, eb);
    }
    // Everything drawn decides the bounds, for the same reason as on open: a
    // second cluster far from the median has to stay reachable.
    const content = M.contentBounds?.(ents) ?? b;
    b = content ?? b;
    bounds = b;
    if (layoutI < 0) {
      modelBounds = b;
      modelIdx = M.buildIndex(modelEnts, modelBounds!);
      idx = modelIdx;
    } else {
      layoutIdxCache.delete(layoutI);
      idx = M.buildIndex(ents, bounds!);
      layoutIdxCache.set(layoutI, idx);
    }
    try {
      commitModify(before, after);
    } catch {
      markDirty();
    }
    view = M.fitView(bounds!, view.w, view.h, 0.06, 0);
    draw();
    logCmd(`PLAN: straightened ${ang >= 0 ? "+" : ""}${ang.toFixed(2)}° — drawing aligned to world axes.`);
  }

  /** 3D-orbit mode: drag rolls the view (view.rot) for inspection before PLAN. */
  let orbitMode = false;
  function setOrbitMode(on: boolean): void {
    orbitMode = on;
    logCmd(on ? "3DORBIT: drag on the canvas to roll the view. Esc or PLAN to exit." : "3DORBIT off.");
  }

  function goTo(x: number, y: number, scale?: number) {
    pushView();
    view = { ...view, cx: x, cy: y, scale: scale ?? view.scale };
    draw();
  }

  /* ── Style tools (linetypes, fonts, text styles, match properties) ── */
  let matchSrc: DxfEntity | null = null;
  /** CIRCLE creation mode — drawing workspace: Center-radius (default), 2P, 3P. */
  let circleMode: "center" | "2p" | "3p" = "center";
  /**
   * ARC creation mode (A10) — drawing workspace, mirroring AutoCAD's ARC
   * options: "3p" (default, three points on the arc), "cse" (centre first,
   * then start and end), "sce" (start, then centre, then end), "sea"
   * (start, then end, then angle or radius), "csa" (centre, then start,
   * then angle or chord length). Reset by setTool like circleMode.
   */
  let arcMode: "3p" | "cse" | "sce" | "sea" | "csa" = "3p";
  /** Last status prompt shown (for dyn input / status bar). */
  let acadPromptText = "";

  const styleApi: CadStyleApi = {
    doc: () => doc,
    entities: () => ents,
    selection: () => [...sel],
    commitModify: (before, after) => commitModify(before, after),
    addEntity: (e) => addDraftEntity(e),
    redraw: () => draw(),
    log: (m) => logCmd(m),
    refreshLayers: () => buildLayers(),
    currentLayer: () => currentLayer,
    lineweightDisplay: () => lwtOn,
    setLineweightDisplay: (on: boolean) => { lwtOn = on; updateStatus(); draw(); },
  };
  const lineweightPxFor = (e: DxfEntity): number => {
    let mm = e.lineweight ?? layerOf(e.layer)?.lineweight;
    // Plot style pen assignment (CTB/STB lineweight) wins while plotting.
    if (cmode === "style" && plotStyle) {
      const r = resolvePlotStyle(plotStyle.table, plotEntryOf(e));
      if (r.lineweightMm != null) mm = r.lineweightMm;
    }
    return mm != null ? lineweightPx(mm) : lw;
  };

  /* ── OpenCADStudio absorption: embedded preview + LandXML + DATAEXTRACT ── */

  let previewEl: HTMLDivElement | null = null;
  const hidePreviewPlaceholder = (): void => {
    previewEl?.remove();
    previewEl = null;
  };

  /** Paint the DWG's embedded thumbnail over the canvas while the parse runs. */
  function showPreviewPlaceholder(pv: DwgPreviewImage): void {
    hidePreviewPlaceholder();
    const host = cv.parentElement;
    if (!host) return;
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    const d = document.createElement("div");
    d.style.cssText =
      "position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:#212830;z-index:6;pointer-events:none";
    const img = document.createElement("img");
    img.src = pv.url;
    img.alt = "Embedded drawing preview";
    img.style.cssText = "max-width:68%;max-height:68%;border:1px solid #38404d;box-shadow:0 10px 34px rgba(0,0,0,.45);background:#fff";
    const cap = document.createElement("div");
    cap.style.cssText = "font:12px var(--font-sans,system-ui);color:#9aa4b2;text-align:center;padding:0 20px";
    cap.textContent = `Reading ${name || "drawing"}… — showing the native embedded preview (${pv.format.toUpperCase()} ${pv.width}×${pv.height})`;
    d.append(img, cap);
    host.appendChild(d);
    previewEl = d;
  }

  /** LandXML CgPoints → POINT entities + name labels on a "LandXML Points" layer. */
  async function importLandXml(f: File): Promise<void> {
    try {
      // Size bound + entity-declaration ban BEFORE the text is read and
      // regex-parsed (issue #90). The parser itself caps CgPoints at
      // LANDXML_MAX_POINTS; a file over either bound is refused, not
      // truncated, so the drawing is never half-imported.
      const sizeGuard = guardSize("landxml", f.size);
      if (!sizeGuard.ok) { logCmd(`LandXML import: ${sizeGuard.reason}`); return; }
      const text = await f.text();
      const xmlGuard = guardXmlText(text);
      if (!xmlGuard.ok) { logCmd(`LandXML import: ${xmlGuard.reason}`); return; }
      if (!isLandXml(text)) {
        logCmd("LandXML import: not a LandXML file (expected <LandXML> with CgPoints).");
        return;
      }
      const pts = parseLandXmlPoints(text);
      if (!pts.length) {
        logCmd("LandXML import: no CgPoint elements found.");
        return;
      }
      if (!doc) {
        logCmd("LandXML import: open or create a drawing first.");
        return;
      }
      let lyr = doc.layers.find((l) => l.name === "LandXML Points");
      if (!lyr) {
        lyr = { name: "LandXML Points", color: 4, rgb: 0x00b0f0 };
        doc.layers.push(lyr);
      }
      hidden.delete(lyr.name);
      const b = bounds ?? modelBounds;
      const span = b ? Math.max(b.maxX - b.minX, b.maxY - b.minY) : 0;
      const h = span > 0 ? span / 50 : 1;
      const list: DxfEntity[] = [];
      for (const p of pts) {
        list.push({ type: "POINT", layer: lyr.name, position: { x: p.x, y: p.y } });
        const label = p.name || p.desc;
        if (label)
          list.push({
            type: "TEXT",
            layer: lyr.name,
            position: { x: p.x, y: p.y + h * 0.35 },
            height: h,
            value: label,
          });
      }
      addEntities(list);
      draw();
      logCmd(
        `LandXML: imported ${pts.length} survey point(s) onto layer "${lyr.name}" (north → CAD Y, east → CAD X).`,
      );
    } catch (err) {
      logCmd(`LandXML import failed: ${(err as Error).message}`);
    }
  }

  /** DATAEXTRACT — export every entity's data as CSV (layer, type, colour, geometry). */
  function extractEntityCsv(): void {
    if (!doc || !modelEnts.length) {
      logCmd("DATAEXTRACT: nothing to export — open a drawing first.");
      return;
    }
    const esc = (v: string): string => (/[,"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const rows: string[] = [
      "handle,type,layer,color,linetype,lineweight_mm,text,x,y",
    ];
    for (const e of modelEnts) {
      const anchor =
        e.type === "LINE"
          ? e.start
          : e.type === "CIRCLE" || e.type === "ARC"
            ? e.center
            : e.type === "LWPOLYLINE"
              ? (e.points[0] ?? null)
              : e.type === "TEXT" || e.type === "POINT"
                ? e.position
                : null;
      rows.push(
        [
          String((e as { handle?: string }).handle ?? ""),
          e.type,
          e.layer,
          e.rgb != null ? `#${e.rgb.toString(16).padStart(6, "0").toUpperCase()}` : e.color != null ? `ACI ${e.color}` : "ByLayer",
          e.lineType ?? "ByLayer",
          e.lineweight != null ? String(e.lineweight) : "default",
          e.type === "TEXT" ? e.value : "",
          anchor ? anchor.x.toFixed(4) : "",
          anchor ? anchor.y.toFixed(4) : "",
        ]
          .map((c) => esc(String(c)))
          .join(","),
      );
    }
    download(new Blob([rows.join("\r\n")], { type: "text/csv" }), `${base()}-entities.csv`);
    logCmd(`DATAEXTRACT: ${modelEnts.length} entities written to ${base()}-entities.csv`);
  }

  /* ── drawing workspace Drafting Engine ── */
  function addDraftEntity(e: DxfEntity): void {
    const wasEmpty = ents.length === 0;
    ents.push(e);
    // In model space ents IS modelEnts (same array) — pushing again would
    // duplicate the entity (it counted twice in CENSUS and saved twice).
    // The guard mirrors addEntities; in paper space the lists differ and
    // the model list still needs the push. Inside a BEDIT session `ents`
    // is the session's working copy — never mirror into the model (A9).
    if (layoutI < 0 && modelEnts !== ents && !blockEdit) modelEnts.push(e);
    const eb = M.entityBBox(e);
    bounds = M.extendBounds(bounds, wasEmpty, eb);
    idx = M.buildIndex(ents, bounds);
    syncSpaceIndex();
    pushUndoAct({ type: "add", entities: [e] });
    markDirty();
    redoStack.length = 0;
    showProps();
    draw();
  }

  function eraseSelected(): void {
    if (!sel.size) {
      logCmd(`Command: ERASE — ${domT("0 found")}`);
      return;
    }
    const fixedSel = [...sel].map((i) => ents[i]).filter((e): e is DxfEntity => !!e && fixedEnts.has(e));
    if (fixedSel.length) {
      logCmd("CONSTRAINT: fixed object(s) in the selection — run UNFIX to erase them.");
      return;
    }
    const lockedSel = [...sel].map((i) => ents[i]).filter((e): e is DxfEntity => !!e && isLayerLocked(e.layer));
    if (lockedSel.length) {
      logCmd("LAYER: locked-layer object(s) in the selection — unlock the layer to erase them.");
      return;
    }
    const removed: DxfEntity[] = [];
    const keep: DxfEntity[] = [];
    ents.forEach((e, i) => {
      if (sel.has(i)) removed.push(e);
      else keep.push(e);
    });
    pushUndoAct({ type: "delete", entities: removed });
    markDirty();
    redoStack.length = 0;
    ents = keep;
    // 2D-21: inside a BEDIT session the stashed model must not be rebound
    // to the session's list — the session edits `ents` only.
    if (layoutI < 0 && !blockEdit) modelEnts = keep;
    sel.clear();
    selected = -1;
    rebuildIndex();
    showProps();
    draw();
    logCmd(`Command: ERASE — ${removed.length} object(s) deleted`);
  }

  /** Replaces entity `oldE` with `newE` (identity-based) in one list. */
  const replaceEntityIn = (list: DxfEntity[], oldE: DxfEntity, newE: DxfEntity): void => {
    const cu = entUid.get(oldE);
    if (cu && !entUid.has(newE)) entUid.set(newE, cu);
    const i = list.indexOf(oldE);
    if (i >= 0) list[i] = newE;
  };

  /** Replaces entity `oldE` with `newE` (identity-based) in ents / modelEnts. */
  const replaceEntity = (oldE: DxfEntity, newE: DxfEntity): void => {
    replaceEntityIn(ents, oldE, newE);
    if (modelEnts !== ents) replaceEntityIn(modelEnts, oldE, newE);
  };

  const rebuildIndex = (): void => {
    setActiveBlocks(doc?.blocks);
    let b: M.BBox | null = null;
    for (const e of ents) b = M.unionBBox(b, M.entityBBox(e));
    bounds = b ?? { minX: 0, minY: 0, maxX: 1, maxY: 1 };
    idx = M.buildIndex(ents, bounds);
    syncSpaceIndex();
  };

  /**
   * Keep the cached per-space index in step after the live entity list
   * changed (A13): activate() reuses the cached model / layout index on
   * a switch back, so a rebuild that only refreshed the live `idx` left
   * picks stale after a layout round-trip (an undone entity stayed
   * pickable, a modified one kept its old box). modelBounds only follows
   * when the space is non-empty, so an emptied drawing keeps its default
   * sheet frame.
   */
  const syncSpaceIndex = (): void => {
    if (!idx) return;
    if (layoutI < 0) {
      modelIdx = idx;
      if (ents.length) modelBounds = bounds;
    } else {
      layoutIdxCache.set(layoutI, idx);
    }
  };

  /**
   * Refresh the cached index of a space that is not currently on screen
   * (A13): an undo/redo landing in another space changes that space's
   * list, so its cached index — and the model bounds — would go stale and
   * picks after the switch back would miss the restored entities. A
   * layout entry is simply dropped; activate() rebuilds it on the next
   * switch into that layout.
   */
  const refreshOffscreenSpace = (space: number, list: DxfEntity[]): void => {
    if (space < 0) {
      let b: M.BBox | null = null;
      for (const e of list) b = M.unionBBox(b, M.entityBBox(e));
      if (list.length && b) modelBounds = b;
      modelIdx = M.buildIndex(list, modelBounds ?? { minX: 0, minY: 0, maxX: 1, maxY: 1 });
    } else {
      layoutIdxCache.delete(space);
    }
  };

  /**
   * P0-06: undo/redo failure path. The AcadParity list helpers are pure
   * and never throw, and replaceEntityIn silently no-ops when its target
   * is gone — so a step can "succeed" while leaving the drawing wrong.
   * These validators check the result actually contains what the step
   * should have produced; on any mismatch the caller restores the
   * pre-step snapshot, does NOT move the act to the other stack, keeps
   * the drawing dirty and tells the user — instead of reporting
   * "Command: UNDO" over a half-applied step.
   */
  const undoResultOk = (next: DxfEntity[], act: UndoAction): boolean => {
    switch (act.type) {
      case "add":
        return !(act.entities ?? []).some((e) => next.includes(e));
      case "delete": {
        const removed = act.entities ?? [];
        if (!removed.every((e) => next.includes(e))) return false;
        if (act.indices && act.indices.length === removed.length) {
          return act.indices.every((idx, i) => next[idx] === removed[i]);
        }
        return true;
      }
      case "modify":
        return (act.before ?? []).every((e) => next.includes(e));
      case "replace":
        return (act.before ?? []).every((e) => next.includes(e)) &&
          !(act.after ?? []).some((e) => next.includes(e));
      case "order":
        return !act.orderBefore || (next.length === act.orderBefore.length &&
          next.every((e, i) => e === act.orderBefore![i]));
    }
  };
  const redoResultOk = (next: DxfEntity[], act: UndoAction): boolean => {
    switch (act.type) {
      case "add":
        return (act.entities ?? []).every((e) => next.includes(e));
      case "delete":
        return !(act.entities ?? []).some((e) => next.includes(e));
      case "modify":
        return (act.after ?? []).every((e) => next.includes(e));
      case "replace":
        return (act.after ?? []).every((e) => next.includes(e)) &&
          !(act.before ?? []).some((e) => next.includes(e));
      case "order":
        return !act.orderAfter || (next.length === act.orderAfter.length &&
          next.every((e, i) => e === act.orderAfter![i]));
    }
  };
  /** Shared failure reporting for undo()/redo() — call after restoring the pre-step snapshot. */
  const reportUndoRedoFailure = (verb: "UNDO" | "REDO", reason: string): void => {
    markDirty();
    rebuildIndex();
    sel.clear();
    showProps();
    draw();
    logCmd(`${verb} failed: ${reason} — the drawing was restored to its previous state; nothing was ${verb === "UNDO" ? "undone" : "redone"}.`);
    status(`${verb === "UNDO" ? "Undo" : "Redo"} failed — drawing unchanged`);
  };

  /**
   * UNDO applies the action in the space it was made in (A13): the action
   * carries its owning space (`space`, stamped at push time), so an edit
   * made in model space is undone in model space even when the user has
   * since switched to a paper layout — and never leaks model entities into
   * a layout's entity list. The current space is left alone when the
   * action belongs elsewhere; its view is only refreshed when the action
   * touched the space on screen.
   */
  function undo(): void {
    // 2D-21: undo inside a BEDIT session applies only the session's own
    // acts, against the session's working copy (`ents`). The outer acts
    // underneath stay untouched — the old code refused outright because a
    // session act stamped to model space would corrupt the stashed model.
    if (blockEdit) {
      const act = undoStack[undoStack.length - 1];
      if (!act || !act.inBlockEdit) { logCmd("Nothing to undo in this BEDIT session."); return; }
      undoStack.pop();
      // P0-06 failure path: snapshot first; on any failure restore the
      // snapshot, do NOT push to redo, keep dirty and report.
      const beforeList = ents.slice();
      const beforeBlocks = snapBlocks();
      restoreBlocks(act.blocksBefore);
      let next: DxfEntity[];
      try {
        next = AcadParity.undoEntityList(ents, act);
        if (act.type === "modify") {
          const before = act.before ?? [];
          const after = act.after ?? [];
          for (let i = 0; i < after.length; i++) replaceEntityIn(next, after[i], before[i]);
        }
        if (!undoResultOk(next, act)) throw new Error(`result did not contain the expected entities for a ${act.type} undo`);
      } catch (e) {
        ents = beforeList;
        restoreBlocks(beforeBlocks);
        pushUndoAct(act); // failed step stays undoable (retryable); it must NOT move to redo
        reportUndoRedoFailure("UNDO", e instanceof Error ? e.message : String(e));
        return;
      }
      ents = next;
      redoStack.push(act);
      rebuildIndex();
      sel.clear();
      showProps();
      draw();
      logCmd("Command: UNDO");
      return;
    }
    const act = undoStack.pop();
    if (!act) {
      logCmd("Nothing to undo.");
      return;
    }
    // A session act cannot survive closeBlockEdit's truncation; if one is
    // ever found here, drop it and try the next instead of applying it to
    // the drawing.
    if (act.inBlockEdit) { undo(); return; }
    const space = act.space ?? -1;
    const owned = space < 0 ? modelEnts : doc?.layouts?.[space]?.entities;
    // A layout the action belongs to can only disappear with the document;
    // fall back to the current space rather than dropping the undo.
    const list = owned ?? ents;
    // P0-06 failure path: snapshot the owning list (and blocks) first.
    const beforeList = list.slice();
    const beforeBlocks = snapBlocks();
    restoreBlocks(act.blocksBefore);
    let next: DxfEntity[];
    try {
      next = AcadParity.undoEntityList(list, act);
      if (act.type === "modify") {
        const before = act.before ?? [];
        const after = act.after ?? [];
        for (let i = 0; i < after.length; i++) replaceEntityIn(next, after[i], before[i]);
      }
      if (!undoResultOk(next, act)) throw new Error(`result did not contain the expected entities for a ${act.type} undo`);
    } catch (e) {
      // Restore the owning list (and the on-screen alias). The act goes
      // back on the undo stack (retryable) and is NOT pushed to redo, so
      // a half-applied step can never be re-applied from a corrupt state.
      if (space < 0) {
        modelEnts = beforeList;
        if (doc) doc.entities = beforeList;
      } else if (doc?.layouts?.[space]) {
        doc.layouts[space].entities = beforeList;
      }
      if (list !== ents) refreshOffscreenSpace(space, beforeList);
      if (list === ents) ents = beforeList;
      restoreBlocks(beforeBlocks);
      pushUndoAct(act);
      reportUndoRedoFailure("UNDO", e instanceof Error ? e.message : String(e));
      return;
    }
    if (space < 0) {
      modelEnts = next;
      if (doc) doc.entities = next;
    } else if (doc?.layouts?.[space]) {
      doc.layouts[space].entities = next;
    }
    // The edit landed in a space that is not on screen: refresh that
    // space's cached index now, or picks go stale after the switch back.
    if (list !== ents) refreshOffscreenSpace(space, next);
    if (list === ents) ents = next;
    redoStack.push(act);
    rebuildIndex();
    // Selection holds indices into the old entity list; after a replace they may point past the end.
    sel.clear();
    showProps();
    draw();
    logCmd("Command: UNDO");
  }

  function redo(): void {
    // 2D-21: see undo() — redo inside a BEDIT session re-applies only the
    // session's own acts, against the session's working copy.
    if (blockEdit) {
      const act = redoStack[redoStack.length - 1];
      if (!act || !act.inBlockEdit) { logCmd("Nothing to redo in this BEDIT session."); return; }
      redoStack.pop();
      // P0-06 failure path: snapshot first; on failure restore, keep the
      // act on the redo stack (retryable), do NOT push it to undo.
      const beforeList = ents.slice();
      const beforeBlocks = snapBlocks();
      restoreBlocks(act.blocksAfter);
      let next: DxfEntity[];
      try {
        next = AcadParity.redoEntityList(ents, act);
        if (act.type === "modify") {
          const before = act.before ?? [];
          const after = act.after ?? [];
          for (let i = 0; i < before.length; i++) replaceEntityIn(next, before[i], after[i]);
        }
        if (!redoResultOk(next, act)) throw new Error(`result did not contain the expected entities for a ${act.type} redo`);
      } catch (e) {
        ents = beforeList;
        restoreBlocks(beforeBlocks);
        redoStack.push(act);
        reportUndoRedoFailure("REDO", e instanceof Error ? e.message : String(e));
        return;
      }
      ents = next;
      pushUndoAct(act);
      markDirty();
      rebuildIndex();
      sel.clear();
      showProps();
      draw();
      logCmd("Command: REDO");
      return;
    }
    const act = redoStack.pop();
    if (!act) {
      logCmd("Nothing to redo.");
      return;
    }
    // See undo(): a session act cannot survive its session.
    if (act.inBlockEdit) { redo(); return; }
    const space = act.space ?? -1;
    const owned = space < 0 ? modelEnts : doc?.layouts?.[space]?.entities;
    const list = owned ?? ents;
    // P0-06 failure path: snapshot the owning list (and blocks) first.
    const beforeList = list.slice();
    const beforeBlocks = snapBlocks();
    restoreBlocks(act.blocksAfter);
    let next: DxfEntity[];
    try {
      next = AcadParity.redoEntityList(list, act);
      if (act.type === "modify") {
        const before = act.before ?? [];
        const after = act.after ?? [];
        for (let i = 0; i < before.length; i++) replaceEntityIn(next, before[i], after[i]);
      }
      if (!redoResultOk(next, act)) throw new Error(`result did not contain the expected entities for a ${act.type} redo`);
    } catch (e) {
      // Restore the owning list; the act goes back on the redo stack and
      // is NOT pushed to undo, so a half-applied step can never be
      // re-applied from a corrupt state.
      if (space < 0) {
        modelEnts = beforeList;
        if (doc) doc.entities = beforeList;
      } else if (doc?.layouts?.[space]) {
        doc.layouts[space].entities = beforeList;
      }
      if (list !== ents) refreshOffscreenSpace(space, beforeList);
      if (list === ents) ents = beforeList;
      restoreBlocks(beforeBlocks);
      redoStack.push(act);
      reportUndoRedoFailure("REDO", e instanceof Error ? e.message : String(e));
      return;
    }
    if (space < 0) {
      modelEnts = next;
      if (doc) doc.entities = next;
    } else if (doc?.layouts?.[space]) {
      doc.layouts[space].entities = next;
    }
    // The edit landed in a space that is not on screen: refresh that
    // space's cached index now, or picks go stale after the switch back.
    if (list !== ents) refreshOffscreenSpace(space, next);
    if (list === ents) ents = next;
    pushUndoAct(act);
    markDirty();
    rebuildIndex();
    // Selection holds indices into the old entity list; after a replace they may point past the end.
    sel.clear();
    showProps();
    draw();
    logCmd("Command: REDO");
  }

  /** DRAWORDER — paint the selection over everything (front) or behind
   *  everything (back). Entities render in array order, so this is a pure
   *  reorder; the relative order inside the selection is preserved. */
  function drawOrder(mode: "front" | "back"): void {
    if (!sel.size) {
      logCmd(`DRAWORDER: select objects first, then choose ${mode === "front" ? "Bring to Front" : "Send to Back"}.`);
      return;
    }
    const picked = new Set([...sel].map((i) => ents[i]).filter((e): e is DxfEntity => !!e));
    if (!picked.size) {
      logCmd(`DRAWORDER: ${domT("0 found.")}`);
      return;
    }
    const orderBefore = ents.slice();
    const keep = ents.filter((e) => !picked.has(e));
    const moving = ents.filter((e) => picked.has(e));
    ents = mode === "front" ? [...keep, ...moving] : [...moving, ...keep];
    // 2D-21: see eraseSelected — never rebind the stashed model in-session.
    if (layoutI < 0 && !blockEdit) modelEnts = ents;
    pushUndoAct({ type: "order", orderBefore, orderAfter: ents.slice() });
    markDirty();
    rebuildIndex();
    draw();
    logCmd(`DRAWORDER: ${picked.size} object(s) sent to ${mode === "front" ? "front" : "back"}.`);
  }

  /* ── drawing workspace Modify Engine (MOVE / COPY / ROTATE / MIRROR / SCALE / OFFSET) ── */
  type ModKind = "move" | "copy" | "paste" | "rotate" | "mirror" | "scale";
  type ModStage = "select" | "base" | "second" | "eraseAsk";
  type OffStage = "dist" | "dist2" | "pickObj" | "pickSide";
  interface ModOp {
    kind: ModKind;
    stage: ModStage;
    ghostOf: number[]; // entity indices captured when the op started
    base: M.Pt | null;
    ref: M.Pt | null; // SCALE: cursor position when the factor prompt became active (factor 1.0)
    /** PASTE: clipboard entities being placed (not yet in `ents`). */
    pasteSrc?: DxfEntity[];
    /** PASTE: style carry-over already applied to the target document? */
    carried?: boolean;
    /** PASTE: total entities placed across all clicks in this session. */
    placedCount?: number;
    /** Command name shown in the log (PASTECLIP, INSERT, SVGIMPORT, FIELD). */
    placeLabel?: string;
  }
  /** Entities queued by INSERT / SVGIMPORT / FIELD for the ghost-placement session. */
  let pendingPlacement: { entities: DxfEntity[]; base: { x: number; y: number }; label: string } | null = null;
  let mod: ModOp | null = null;
  let modGhost: DxfEntity[] | null = null;
  let offStage: OffStage = "dist";
  let offDist: number | null = null;
  let offPick: M.Pt | null = null;
  let offTarget = -1;
  let pendingNumeric: ((v: number) => void) | null = null;
  let pendingYesNo: ((yes: boolean) => void) | null = null;
  /** DDEDIT / MLEADER: the next command-line entry is annotation text, not a command. */
  let pendingText: ((s: string) => void) | null = null;
  /** LAYISO snapshot — the hidden set before isolation (LAYUNISO restores it). */
  let preIsoHidden: string[] | null = null;

  /* ── drawing workspace grip editing: select → drag blue hotspots (endpoints, vertices, centers) ── */
  interface GripDrag {
    i: number; // entity index in ents
    gi: number; // grip index in entityGrips(e)
    orig: DxfEntity; // untouched pre-drag object (undo "before")
    startW: M.Pt; // world point where the drag started (Shift axis lock)
    moved: boolean;
    /** A11 grip mode — STRETCH is the historical grip drag. */
    mode: Sel11.GripMode;
    /** World position of the gripped hotspot: base point for move / rotate / scale / mirror. */
    baseW: M.Pt;
    /** Rotate / scale zero reference (angle / distance of the first significant move). */
    refAngle: number | null;
    refDist: number | null;
    /** 2D-12: user-picked Reference point (AutoCAD R) — overrides the auto-captured zero reference. */
    refPt: M.Pt | null;
    /**
     * 2D-12: Reference pick flow — "off" drags live; "awaitRef" waits for
     * the reference-point click (the drag is suspended, not committed);
     * "awaitNew" previews against refPt and commits on the next click.
     */
    refStage: "off" | "awaitRef" | "awaitNew";
  }
  let gripDrag: GripDrag | null = null;
  let gripHover: { i: number; gi: number } | null = null;

  /** Screen-space hit-test on the grips of the current selection (≤ 400 grips, drawing workspace behaviour). */
  function gripAt(sp: { x: number; y: number }): { i: number; gi: number } | null {
    if (!sel.size || sel.size > 128) return null;
    let budget = 400;
    for (const i of sel) {
      const e = ents[i];
      if (!e || !pickable(e)) continue;
      const grips = M.entityGrips(e);
      for (let gi = 0; gi < grips.length && budget > 0; gi++, budget--) {
        const g = grips[gi];
        const s = M.worldToScreen(view, g.x, g.y);
        if (Math.abs(s.x - sp.x) <= 6 && Math.abs(s.y - sp.y) <= 6) return { i, gi };
      }
      if (budget <= 0) return null;
    }
    return null;
  }

  /* ── Dynamic-block parameter grips (A9) ──
   * Orange diamonds on selected INSERTs with a parameter set, and on the
   * block being edited in a BEDIT session. Linear/rotation grips drag to a
   * new value (geometry moves live on instances); flip grips toggle on
   * click; visibility/lookup parameters have no grip — use the Properties
   * panel or DYNPARAM/DYNVIS. In a BEDIT session the grip changes the
   * parameter's DEFAULT value (the session shows the base definition, so
   * its geometry does not move; instances show the evaluated geometry). */
  interface DynGrip {
    /** "instance": a placed INSERT in `ents`; "session": the block in the BEDIT session. */
    scope: "instance" | "session";
    /** Instance scope: the INSERT's index in `ents`. Session scope: -1. */
    i: number;
    param: Dyn9.DynParam;
    /** World point of the grip. */
    at: M.Pt;
  }
  function dynGrips(): DynGrip[] {
    const out: DynGrip[] = [];
    if (blockEdit) {
      const set = dynParamStore.get(blockEdit.session.name);
      if (set) {
        const values = resolvedDynValues(set, undefined);
        for (const p of set.params) {
          const at = Dyn9.paramGripPoint(p, values);
          // A9: the grip sits on the geometry as the OTHER parameters transform it.
          if (at) out.push({ scope: "session", i: -1, param: p, at: Dyn9.dynPointThroughParams(set.params, values, at, p.id) });
        }
      }
      return out;
    }
    if (tool !== "select" && tool !== "box") return out;
    for (const i of sel) {
      const e = ents[i];
      if (!e || e.type !== "INSERT" || !pickable(e)) continue;
      const set = dynParamStore.get(e.name);
      if (!set) continue;
      const def = Dyn9.findDynBlockDef(doc?.blocks, e.name);
      if (!def) continue;
      const values = resolvedDynValues(set, e.dynValues);
      for (const p of set.params) {
        const bp = Dyn9.paramGripPoint(p, values);
        if (!bp) continue;
        out.push({ scope: "instance", i, param: p, at: Dyn9.dynGripWorldPoint(e, def.base, Dyn9.dynPointThroughParams(set.params, values, bp, p.id)) });
      }
    }
    return out;
  }
  function dynGripAt(sp: { x: number; y: number }): DynGrip | null {
    for (const g of dynGrips()) {
      const s = M.worldToScreen(view, g.at.x, g.at.y);
      if (Math.abs(s.x - sp.x) <= 7 && Math.abs(s.y - sp.y) <= 7) return g;
    }
    return null;
  }
  interface DynGripDrag {
    grip: DynGrip;
    /** Instance scope: the pre-drag INSERT (for the undo act). */
    origIns: DxfInsert | null;
    /** Session scope: the pre-drag default value (restored on a click). */
    origValue: Dyn9.DynValue;
    moved: boolean;
  }
  let dynDrag: DynGripDrag | null = null;
  let dynGripHover: DynGrip | null = null;

  /** Apply a dragged value: live on the instance's dynValues, or to the set's default in a session. */
  function applyDynGripValue(g: DynGrip, value: number | boolean): void {
    if (g.scope === "instance") {
      const ins = ents[g.i] as DxfInsert | undefined;
      if (!ins) return;
      ents[g.i] = { ...ins, dynValues: { ...(ins.dynValues ?? {}), [g.param.id]: value } };
    } else if (blockEdit) {
      const set = dynParamStore.get(blockEdit.session.name);
      if (!set) return;
      setDynDefault(set, g.param.id, value);
      dynParamStore.set(set);
    }
  }
  /** Click on a flip grip toggles it immediately (undoable for instances). */
  function toggleDynFlip(g: DynGrip): void {
    if (g.scope === "instance") {
      const ins = ents[g.i] as DxfInsert | undefined;
      if (!ins) return;
      const set = dynParamStore.get(ins.name);
      if (!set) return;
      const values = resolvedDynValues(set, ins.dynValues);
      const next = !(values[g.param.id] === true);
      commitModify([ins], [{ ...ins, dynValues: { ...(ins.dynValues ?? {}), [g.param.id]: next } }]);
      logCmd(`Dynamic block "${ins.name}": ${g.param.name} ${next ? "flipped" : "unflipped"}.`);
      draw();
      return;
    }
    if (!blockEdit) return;
    const set = dynParamStore.get(blockEdit.session.name);
    if (!set) return;
    const values = resolvedDynValues(set, undefined);
    const next = !(values[g.param.id] === true);
    setDynDefault(set, g.param.id, next);
    dynParamStore.set(set);
    saveDynParamSet(set.blockName);
    logCmd(`Dynamic block "${set.blockName}": ${g.param.name} default ${next ? "flipped" : "unflipped"}.`);
    draw();
  }

  function closeSelectionCycle(): void {
    if (selectionCycleOutside) {
      document.removeEventListener("pointerdown", selectionCycleOutside);
      selectionCycleOutside = null;
    }
    selectionCycleEl?.remove();
    selectionCycleEl = null;
  }

  function toggleSelectionCycling(): void {
    selectionCyclingOn = !selectionCyclingOn;
    closeSelectionCycle();
    tools.querySelector("[data-a=selection-cycle]")?.classList.toggle("on", selectionCyclingOn);
    logCmd("SELECTIONCYCLING: <" + (selectionCyclingOn ? "ON" : "OFF") + "> (Ctrl+W)");
  }

  function chooseSelectionCandidate(index: number, add: boolean): void {
    const entity = ents[index];
    if (!entity) return;
    closeSelectionCycle();
    // AutoCAD: a pick on any member takes the whole group (PICKSTYLE 1).
    const group = groupPickOn ? AcadParity.groupContaining(cadGroups, entity) : null;
    if (group) {
      const ids = AcadParity.groupMemberIndices(group, ents);
      setSel(ids.length ? ids : [index], add);
      logCmd(`Selected GROUP "${group.name}" (${ids.length || 1} object${(ids.length || 1) === 1 ? "" : "s"}).`);
      draw();
      return;
    }
    setSel([index], add);
    logCmd("Selected " + entity.type + " on layer " + entity.layer + ".");
    draw();
  }

  function openSelectionCycle(candidates: M.PickCandidate[], sp: M.Pt, add: boolean): void {
    closeSelectionCycle();
    const menu = document.createElement("div");
    menu.className = "obs-cad-selection-cycle";
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", "Choose overlapping drawing object");
    menu.style.cssText = "position:fixed;z-index:2147483000;width:250px;max-width:calc(100vw - 16px);max-height:min(360px,60vh);overflow:auto;padding:8px;border:1px solid #475569;border-radius:9px;background:#111827;color:#e5e7eb;box-shadow:0 14px 38px rgba(0,0,0,.38);font:12px system-ui,sans-serif";
    const heading = document.createElement("div");
    heading.textContent = "Choose object · 1–9 or Esc";
    heading.style.cssText = "font-weight:700;padding:3px 5px 8px;color:#cbd5e1";
    menu.append(heading);
    candidates.forEach((candidate, position) => {
      const entity = ents[candidate.index];
      if (!entity) return;
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "option");
      button.style.cssText = "display:block;width:100%;text-align:start;border:0;border-radius:5px;padding:7px 8px;margin:2px 0;background:#1f2937;color:#f8fafc;cursor:pointer;font:inherit";
      const detail = entity.type === "TEXT" ? " · " + String(entity.value ?? "").slice(0, 28) : "";
      button.textContent = (position + 1) + ".  " + entity.type + " · Layer " + entity.layer + detail;
      button.addEventListener("mouseenter", () => { button.style.background = "#334155"; });
      button.addEventListener("mouseleave", () => { button.style.background = "#1f2937"; });
      button.addEventListener("click", () => chooseSelectionCandidate(candidate.index, add));
      menu.append(button);
    });
    menu.addEventListener("pointerdown", (event) => event.stopPropagation());
    document.body.append(menu);
    const rect = cv.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - 258, rect.left + sp.x + 14));
    const top = Math.max(8, Math.min(window.innerHeight - Math.min(menu.offsetHeight, 360) - 8, rect.top + sp.y + 14));
    menu.style.left = left + "px";
    menu.style.top = top + "px";
    selectionCycleEl = menu;
    selectionCycleOutside = (event: PointerEvent) => {
      if (!menu.contains(event.target as Node)) closeSelectionCycle();
    };
    document.addEventListener("pointerdown", selectionCycleOutside);
    menu.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }

  function handleSelectionClick(sp: M.Pt, wp: M.Pt, add: boolean): void {
    const candidates = idx ? M.pickEntities(idx, ents, wp.x, wp.y, 8 / view.scale, pickable, 32) : [];
    if (selectionCyclingOn && candidates.length > 1) {
      openSelectionCycle(candidates, sp, add);
      return;
    }
    if (candidates.length) chooseSelectionCandidate(candidates[0].index, add);
    else if (!add) setSel([]);
    // A plain click restarts any Ctrl+click cycle at this spot.
    cycleState = null;
  }

  /* ── A11: fence / lasso selection, Ctrl+click cycling, grip modes ── */
  let cycleState: Sel11.CycleState | null = null;

  /** Ctrl+click on overlapping objects: cycle them one at a time (AutoCAD). */
  function handleCycleClick(sp: M.Pt, wp: M.Pt): void {
    const candidates = idx ? M.pickEntities(idx, ents, wp.x, wp.y, 8 / view.scale, pickable, 32) : [];
    // The key is the SCREEN spot (3 px buckets): the world point of the
    // same screen click drifts when the canvas shifts a few pixels after
    // the first pick populates the Properties panel, and a world key
    // rounded fine would restart the cycle instead of advancing it.
    const key = `${Math.round(sp.x / 3)},${Math.round(sp.y / 3)}`;
    const next = Sel11.cycleNext(candidates.map((c) => c.index), cycleState, key);
    if (!next) {
      cycleState = null;
      setSel([]);
      return;
    }
    cycleState = next.state;
    chooseSelectionCandidate(next.index, false);
    if (next.state.candidates.length > 1) {
      logCmd(`Ctrl+click cycle: ${next.state.pos + 1} of ${next.state.candidates.length} — Ctrl+click again for the next object.`);
    }
  }

  /** Finish FENCE: select everything the fence polyline crossed. */
  function finishFence(): void {
    const fencePts = [...pts];
    pts = [];
    // WP/CP reuse this point collection: the points are a closed polygon and the
    // selection is by containment (window) or by touch (crossing).
    const polyMode = selectPolyMode;
    selectPolyMode = null;
    if (polyMode && fencePts.length >= 3 && idx) {
      const ids = Sel11.selectByLasso(idx, ents, fencePts, polyMode, pickable);
      setSel(ids);
      logCmd(
        polyMode === "window"
          ? `Window polygon selected ${ids.length} object(s) (fully inside)`
          : `Crossing polygon selected ${ids.length} object(s) (any touch)`,
      );
      setTool("select");
      logCmd("Command: *Complete*");
      return;
    }
    if (fencePts.length >= 2 && idx) {
      const ids = Sel11.selectByFence(idx, ents, fencePts, pickable, 8 / view.scale);
      setSel(ids);
      logCmd(`FENCE selected ${ids.length} object(s).`);
    }
    setTool("select");
    logCmd("Command: *Complete*");
  }

  /** Finish LASSO: select by the freehand loop (window / crossing by drag direction). */
  function finishLasso(): void {
    const loop = [...pts];
    pts = [];
    if (loop.length >= 3 && idx) {
      const mode = Sel11.lassoModeFromPath(loop, loop[0], 8 / view.scale);
      const ids = Sel11.selectByLasso(idx, ents, loop, mode, pickable);
      setSel(ids);
      logCmd(`${mode === "window" ? "Lasso window" : "Lasso crossing"} selected ${ids.length} object(s).`);
    }
    setTool("select");
    logCmd("Command: *Complete*");
  }

  /** Switch the in-progress grip drag to another mode (preview restarts from the pre-drag object). */
  function setGripMode(mode: Sel11.GripMode): void {
    if (!gripDrag || gripDrag.mode === mode) return;
    ents[gripDrag.i] = gripDrag.orig;
    gripDrag.mode = mode;
    gripDrag.refAngle = null;
    gripDrag.refDist = null;
    // 2D-12: a mode switch drops the Reference pick as well as the auto-captured one.
    gripDrag.refPt = null;
    gripDrag.refStage = "off";
    gripDrag.moved = false;
    showAcadPrompt(`Grip mode: ${Sel11.GRIP_MODE_LABELS[mode]} — drag to ${mode === "stretch" ? "stretch the grip" : mode === "move" ? "move the object" : mode === "rotate" ? "rotate about the grip" : mode === "scale" ? "scale about the grip" : "mirror across the grip"} (Enter cycles, right-click for the menu${mode === "move" || mode === "rotate" || mode === "scale" ? ", R = Reference" : ""}).`);
    draw();
  }

  /** Enter / Space during a grip drag cycles Stretch → Move → Rotate → Scale → Mirror. */
  function cycleGripMode(): void {
    if (!gripDrag) return;
    setGripMode(Sel11.nextGripMode(gripDrag.mode));
  }

  /**
   * 2D-12 — arm the Reference option for the in-progress grip drag
   * (AutoCAD R during a grip edit). Only Move / Rotate / Scale take a
   * reference: Stretch has no zero reference to replace and Mirror has
   * no reference length or angle. The live preview restarts from the
   * pre-drag object and the drag suspends until the reference point
   * (then the new point) is clicked — releasing the pointer while the
   * reference point is awaited neither commits nor cancels the drag.
   */
  function armGripReference(): void {
    if (!gripDrag) return;
    if (gripDrag.mode !== "move" && gripDrag.mode !== "rotate" && gripDrag.mode !== "scale") {
      logCmd(`Reference is available for grip Move, Rotate and Scale — not ${Sel11.GRIP_MODE_LABELS[gripDrag.mode]}.`);
      return;
    }
    closeGripMenu();
    ents[gripDrag.i] = gripDrag.orig;
    gripDrag.refPt = null;
    gripDrag.refStage = "awaitRef";
    gripDrag.refAngle = null;
    gripDrag.refDist = null;
    gripDrag.moved = false;
    showAcadPrompt(`Grip ${Sel11.GRIP_MODE_LABELS[gripDrag.mode]} — Reference: specify reference point (Esc cancels).`);
    draw();
  }

  /** 2D-12: prompt once the reference point is picked (per mode). */
  function gripReferencePrompt(): string {
    if (!gripDrag || gripDrag.mode === "stretch" || gripDrag.mode === "mirror") return "";
    const ref = gripDrag.refAngle !== null && gripDrag.refDist !== null
      ? gripDrag.mode === "rotate"
        ? `reference angle ${fmt(gripDrag.refAngle)}°`
        : `reference length ${fmt(gripDrag.refDist)}`
      : "reference point set";
    const next = gripDrag.mode === "move" ? "specify new point" : gripDrag.mode === "rotate" ? "specify new angle" : "specify new length";
    return `Grip ${Sel11.GRIP_MODE_LABELS[gripDrag.mode]} — Reference: ${ref} — ${next} (click, or drag and release; Esc cancels).`;
  }

  /**
   * 2D-12: handle a canvas click while a Reference pick is pending.
   * Returns true when the click was consumed. Awaiting the reference
   * point: a pick on the grip itself is refused (a zero-length
   * reference is unusable) and the flow stays in "awaitRef". Awaiting
   * the new point: the transform is applied against the reference and
   * the pointer release commits it through the normal grip-drag path.
   */
  function onGripReferenceClick(p: M.Pt): boolean {
    if (!gripDrag || gripDrag.refStage === "off") return false;
    if (gripDrag.refStage === "awaitRef") {
      const ref = Sel11.gripRefFromPoint(gripDrag.baseW, p, 4 / view.scale);
      if (!ref) {
        logCmd("Reference point is on the grip — pick a point farther away.");
        return true;
      }
      gripDrag.refPt = { x: p.x, y: p.y };
      gripDrag.refStage = "awaitNew";
      gripDrag.refAngle = ref.angleDeg;
      gripDrag.refDist = ref.dist;
      showAcadPrompt(gripReferencePrompt());
      draw();
      return true;
    }
    const e = ents[gripDrag.i];
    if (!e) return true;
    const res = Sel11.applyGripMode(
      gripDrag.orig,
      gripDrag.mode,
      gripDrag.baseW,
      gripDrag.refAngle === null ? null : { angleDeg: gripDrag.refAngle, dist: gripDrag.refDist ?? 0 },
      p,
      gripDrag.gi,
      4 / view.scale,
      gripDrag.refPt,
    );
    if (!res) {
      logCmd(`Reference: this ${gripDrag.orig.type} cannot be edited in ${Sel11.GRIP_MODE_LABELS[gripDrag.mode]} mode — Esc cancels.`);
      return true;
    }
    ents[gripDrag.i] = res.entity;
    gripDrag.moved = true;
    draw();
    return true;
  }

  /**
   * Grip right-click menu (A11): the five grip modes for the drag in
   * progress, styled like the snap-override menu. Picking a mode keeps
   * the drag alive — the next pointer move drags in the new mode.
   *
   * Escape dismissal (2D-13): the menu never receives focus, so its own
   * keydown listener cannot fire — and the global escape-all orchestrator
   * consumes bare Escape first, so a private window keydown listener
   * would never fire either. The menu therefore registers as an
   * escape-all scope (the sanctioned extension point) on first open;
   * one Escape press closes the menu (and, via the other scopes, cancels
   * the drag, as Escape already did).
   */
  let gripMenuEl: HTMLElement | null = null;
  let gripMenuClose: ((e: PointerEvent) => void) | null = null;
  let gripMenuEscapeRegistered = false;

  /** Remove the open grip menu (if any) and its outside-click closer. */
  function closeGripMenu(): boolean {
    if (!gripMenuEl) return false;
    gripMenuEl.remove();
    gripMenuEl = null;
    if (gripMenuClose) {
      document.removeEventListener("pointerdown", gripMenuClose, true);
      gripMenuClose = null;
    }
    return true;
  }

  function showGripModeMenu(ev: MouseEvent): void {
    ev.preventDefault();
    ev.stopPropagation();
    closeGripMenu();
    document.querySelectorAll(".obs-cad-context-menu").forEach((n) => n.remove());
    const menu = document.createElement("div");
    menu.className = "obs-cad-context-menu";
    menu.setAttribute("data-obs-ui", "1");
    menu.style.cssText = "position:fixed;z-index:20000;min-width:245px;max-height:80vh;overflow:auto;padding:5px 0;background:#171d27;color:#f2f6fb;border:1px solid #354254;border-radius:7px;box-shadow:0 12px 32px rgba(0,0,0,.48);font:12px 'Segoe UI',system-ui,sans-serif";
    menu.addEventListener("mousedown", (e) => e.stopPropagation());
    const addLabel = (label: string) => { const d = document.createElement("div"); d.textContent = label; d.style.cssText = "padding:5px 11px 3px;color:#aebccd;font-size:9px;font-weight:700;letter-spacing:.08em"; menu.appendChild(d); };
    const addItem = (mode: Sel11.GripMode) => {
      const b = document.createElement("button"); b.type = "button";
      b.setAttribute("data-grip-mode", mode);
      b.disabled = gripDrag?.mode === mode;
      b.textContent = (gripDrag?.mode === mode ? "✓ " : "") + Sel11.GRIP_MODE_LABELS[mode];
      b.style.cssText = "display:flex;align-items:center;width:100%;gap:18px;padding:7px 11px;border:0;border-radius:0;background:transparent;text-align:start;color:inherit;font:inherit;cursor:" + (b.disabled ? "default" : "pointer") + ";opacity:" + (b.disabled ? ".55" : "1");
      b.onmouseenter = () => { if (!b.disabled) b.style.background = "#263447"; };
      b.onmouseleave = () => { b.style.background = "transparent"; };
      b.onclick = () => { closeGripMenu(); setGripMode(mode); };
      menu.appendChild(b);
    };
    addLabel("GRIP MODE — " + (gripDrag ? Sel11.GRIP_MODE_LABELS[gripDrag.mode].toUpperCase() : ""));
    for (const mode of Sel11.GRIP_MODES) addItem(mode);
    // 2D-12: Reference option (AutoCAD R) — move / rotate / scale only.
    addLabel("REFERENCE");
    const refItem = document.createElement("button");
    refItem.type = "button";
    refItem.setAttribute("data-grip-ref", "1");
    const refOk = !!gripDrag && (gripDrag.mode === "move" || gripDrag.mode === "rotate" || gripDrag.mode === "scale");
    refItem.disabled = !refOk;
    refItem.textContent = "Reference… (R)";
    refItem.style.cssText = "display:flex;align-items:center;width:100%;gap:18px;padding:7px 11px;border:0;border-radius:0;background:transparent;text-align:start;color:inherit;font:inherit;cursor:" + (refOk ? "pointer" : "default") + ";opacity:" + (refOk ? "1" : ".55");
    refItem.onmouseenter = () => { if (refOk) refItem.style.background = "#263447"; };
    refItem.onmouseleave = () => { refItem.style.background = "transparent"; };
    refItem.onclick = () => { closeGripMenu(); armGripReference(); };
    menu.appendChild(refItem);
    document.body.appendChild(menu);
    gripMenuEl = menu;
    const rect = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(6, Math.min(ev.clientX, window.innerWidth - rect.width - 6))}px`;
    menu.style.top = `${Math.max(6, Math.min(ev.clientY, window.innerHeight - rect.height - 6))}px`;
    const close = (e: PointerEvent) => { if (!menu.contains(e.target as Node)) { closeGripMenu(); } };
    gripMenuClose = close;
    document.addEventListener("pointerdown", close, true);
    menu.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeGripMenu(); } });
    if (!gripMenuEscapeRegistered) {
      gripMenuEscapeRegistered = true;
      registerEscapeScope({ id: "cad-grip-menu", priority: 150, cancel: () => closeGripMenu() });
    }
  }

  const isModTool = (t: Tool): t is ModKind =>
    t === "move" || t === "copy" || t === "paste" || t === "rotate" || t === "mirror" || t === "scale";

  /** Clears modify/offset interaction state (no tool change, no logging). */
  function clearModState(): void {
    mod = null;
    modGhost = null;
    offStage = "dist";
    offPick = null;
    offTarget = -1;
    pendingNumeric = null;
    pendingYesNo = null;
    pendingText = null;
  }

  const modTargets = (): DxfEntity[] =>
    mod
      ? mod.kind === "paste"
        ? mod.pasteSrc ?? []
        : mod.ghostOf
            .map((i) => ents[i])
            .filter((e): e is DxfEntity => !!e)
      : [];

  /** Tools that prompt "Select objects:" from the tool itself, not from `mod`. */
  const SELECT_STAGE_TOOLS: ReadonlySet<string> = new Set(["erase", "join", "confix"]);

  /** True while the Select objects prompt is adding; false in Remove mode. */
  let selectAddMode = true;
  /** A typed W/C at the Select objects prompt forces the next band's mode. */
  let selectBandMode: "window" | "crossing" | null = null;
  /**
   * WP / CP at the Select objects prompt: the fence point collection becomes a
   * closed polygon, and the selection is by containment instead of by crossing.
   */
  let selectPolyMode: "window" | "crossing" | null = null;

  /**
   * AutoCAD's Select objects grammar, typed at the prompt.
   *
   * The letters are pick options, not commands: R is REDO, A is ARC, L is LINE,
   * C is CIRCLE, W is WBLOCK and F is FILLET everywhere else, so a line typed at
   * this prompt must be consumed here and never dispatched.
   */
  function consumeSelectStageInput(raw: string): boolean {
    // The modify tools keep their select stage in `mod`; the pick tools (ERASE,
    // JOIN, FIX) prompt from the tool itself. Both are Select objects prompts.
    const inModSelect = !!mod && mod.stage === "select";
    const inToolSelect = !mod && SELECT_STAGE_TOOLS.has(tool as string);
    if (!inModSelect && !inToolSelect) return false;
    const what = cadSelectOption(raw);
    if (!what) return false;
    if (what === "window-polygon" || what === "crossing-polygon") {
      selectPolyMode = what === "window-polygon" ? "window" : "crossing";
      selectBandMode = null;
      setTool("fence");
      logCmd(
        `${what === "window-polygon" ? "WP" : "CP"}: pick polygon points, Enter to close (Esc cancels).`,
      );
      return true;
    }
    if (inToolSelect && (what === "window" || what === "crossing" || what === "fence")) {
      logCmd(`${what === "fence" ? "FENCE" : what.toUpperCase()}: drag the ${what} on the drawing, or press Enter to finish the selection first.`, true);
      return true;
    }
    if (what === "add") { selectAddMode = true; logCmd("Add mode — click objects, or type W/C/F/P/L/ALL."); return true; }
    if (what === "remove") { selectAddMode = false; logCmd("Remove mode — click objects to take them out of the selection."); return true; }
    if (what === "previous") {
      if (restorePreviousSelection()) logCmd(`${sel.size} ${domT("found")}`);
      else logCmd("No previous selection.");
      return true;
    }
    if (what === "last") {
      const i = ents.length - 1;
      if (i >= 0 && pickable(ents[i])) { setSel([i], selectAddMode); logCmd(domT("1 found")); }
      else logCmd(domT("0 found"));
      return true;
    }
    if (what === "all") {
      const ids = ents.map((_, i) => i).filter((i) => pickable(ents[i]));
      setSel(ids, selectAddMode);
      logCmd(`${ids.length} ${domT("found")}`);
      return true;
    }
    if (what === "window" || what === "crossing") {
      selectBandMode = what;
      setTool("box");
      logCmd(what === "window" ? "Specify first corner of the window:" : "Specify first corner of the crossing:");
      return true;
    }
    if (what === "fence") { setTool("fence"); logCmd("Specify first fence point:"); return true; }
    return false;
  }

  function modPrompt(): string {
    if (!mod) return "";
    switch (mod.stage) {
      case "select":
        return "Select objects: (click to add · P = previous selection · Enter / right-click to finish)";
      case "base":
        return mod.kind === "mirror" ? "Specify first point of mirror line:" : "Specify base point:";
      case "eraseAsk":
        return "Erase source objects? [Yes/No] <N>:";
      case "second":
        switch (mod.kind) {
          case "move":
            return "Specify second point or <use first point as displacement>:";
          case "copy":
            return "Specify second point or [Exit]:";
          case "paste":
            return "Click to place the pasted objects — click again for another copy, Enter / Esc to finish:";
          case "rotate":
            return "Specify rotation angle:";
          case "mirror":
            return "Specify second point of mirror line:";
          case "scale":
            return "Specify scale factor:";
        }
    }
  }

  /** Batched add: pushes all entities with a single undo action. */
  function addEntities(list: DxfEntity[]): void {
    if (!list.length) return;
    const firstNew = ents.length;
    const wasEmpty = firstNew === 0;
    // A9: a paper-space add never touches the model list. The mirror push
    // had no space guard, so an import (or paste / REFEDIT) while a sheet
    // was on screen baked the entities into the layout AND the model — QSAVE
    // then wrote each one twice, and a DWG re-import tripled them. Mirrors
    // addDraftEntity: the model list only needs the push in model space,
    // when `ents` was rebound away from `modelEnts` by UNDO / DRAWORDER.
    // Inside a BEDIT session `ents` is the session's working copy — the
    // model list must never get the push there either.
    const targets = blockEdit ? [ents] : SpaceAdd.addTargets(layoutI, modelEnts, ents);
    SpaceAdd.pushToTargets(targets, list);
    let b: M.BBox | null = null;
    for (const e of list) b = b ? M.unionBBox(b, M.entityBBox(e)) : M.entityBBox(e);
    if (b) bounds = M.extendBounds(bounds, wasEmpty, b);
    // Appends go into the existing index (O(added)); a full rebuild only when something leaves its frame.
    if (!(idx && M.indexAppend(idx, ents, firstNew))) idx = M.buildIndex(ents, bounds ?? { minX: 0, minY: 0, maxX: 1, maxY: 1 });
    syncSpaceIndex();
    pushUndoAct({ type: "add", entities: list });
    markDirty();
    redoStack.length = 0;
    showProps();
  }

  /**
   * Add entities to MODEL space while a paper layout is on screen (import /
   * merge). Incoming entities are model entities: they land in the model
   * list only, never in the sheet on screen — `addEntities` targets the
   * current space, so on a layout it would bake them into the sheet instead
   * (the other half of the A9 DWG baking). The undo act is stamped to model
   * space, so UNDO removes them from the model even from a sheet; the
   * offscreen model index is rebuilt now so picks stay correct after the
   * switch back. In model space this is just `addEntities`.
   */
  function addModelEntities(list: DxfEntity[]): void {
    if (!list.length) return;
    if (layoutI < 0) { addEntities(list); return; }
    SpaceAdd.pushToTargets(SpaceAdd.mergeTargets(modelEnts), list);
    if (doc) doc.entities = modelEnts;
    refreshOffscreenSpace(-1, modelEnts);
    pushUndoAct({ type: "add", entities: list, space: -1 });
    markDirty();
    redoStack.length = 0;
  }

  /** In-place transform commit with a single modify undo action. */
  function commitModify(before: DxfEntity[], after: DxfEntity[]): void {
    if (before.some((e) => fixedEnts.has(e))) {
      logCmd("CONSTRAINT: a fixed object is in the selection (FIX). Run UNFIX on it to allow edits.");
      return;
    }
    if (before.some((e) => isLayerLocked(e.layer))) {
      logCmd("LAYER: an object is on a locked layer — unlock the layer to edit it.");
      return;
    }
    // Associative dimensions: defpoints that coincide with moved endpoints
    // ride along, and the rebuilt dimensions join the same undo step.
    const ext = withAssociativeDims(before, after);
    before = ext.before;
    after = ext.after;
    for (let i = 0; i < before.length; i++) replaceEntity(before[i], after[i]);
    pushUndoAct({ type: "modify", before, after });
    markDirty();
    redoStack.length = 0;
    rebuildIndex();
    // Keep the transformed objects selected, like drawing workspace grips.
    sel.clear();
    for (const e of after) {
      const i = ents.indexOf(e);
      if (i >= 0 && selAccept(i)) sel.add(i);
    }
    selected = sel.size ? [...sel][sel.size - 1] : -1;
    showProps();
  }

  /** N→M replacement commit (TRIM / BREAK / EXPLODE / JOIN / FILLET / CHAMFER / AUDIT). */
  function commitReplace(before: DxfEntity[], after: DxfEntity[], blocks?: { before: Record<string, DxfBlockDef> | null; after: Record<string, DxfBlockDef> | null }): void {
    if (!before.length) return;
    if (before.some((e) => fixedEnts.has(e))) {
      logCmd("CONSTRAINT: a fixed object is in the selection (FIX). Run UNFIX on it to allow edits.");
      return;
    }
    if (before.some((e) => isLayerLocked(e.layer))) {
      logCmd("LAYER: an object is on a locked layer — unlock the layer to edit it.");
      return;
    }
    // Associative dimensions follow cutting tools too (TRIM moves an endpoint).
    const ext = withAssociativeDims(before, after);
    before = ext.before;
    after = ext.after;
    const beforeSet = new Set(before);
    const kept = ents.filter((e) => !beforeSet.has(e));
    kept.push(...after);
    ents = kept;
    // 2D-21: see eraseSelected — never rebind the stashed model in-session.
    if (layoutI < 0 && !blockEdit) modelEnts = ents;
    pushUndoAct({ type: "replace", before, after, ...(blocks ? { blocksBefore: blocks.before, blocksAfter: blocks.after } : {}) });
    markDirty();
    redoStack.length = 0;
    rebuildIndex();
    sel.clear();
    for (const e of after) {
      const i = ents.indexOf(e);
      if (i >= 0 && selAccept(i)) sel.add(i);
    }
    selected = sel.size ? [...sel][sel.size - 1] : -1;
    showProps();
  }

  function applyMove(dp: M.Pt): void {
    if (!mod) return;
    const before = modTargets();
    if (!before.length) return;
    commitModify(before, before.map((e) => X.translateEnt(e, dp.x, dp.y)));
    logCmd(`MOVE: ${before.length} object(s) moved by ${fmt(Math.hypot(dp.x, dp.y))}`);
  }

  function placeCopy(dp: M.Pt): void {
    if (!mod) return;
    const src = modTargets();
    if (!src.length) return;
    addEntities(src.map((e) => X.translateEnt(e, dp.x, dp.y)));
    logCmd(`COPY: ${src.length} object(s) copied by ${fmt(Math.hypot(dp.x, dp.y))}`);
  }

  function applyRotate(angleDeg: number): void {
    if (!mod || !mod.base) return;
    const before = modTargets();
    if (!before.length) return;
    commitModify(before, before.map((e) => X.rotateEnt(e, mod!.base!.x, mod!.base!.y, angleDeg)));
    logCmd(`ROTATE: ${before.length} object(s) rotated ${angleDeg.toFixed(2)}°`);
  }

  function applyScale(k: number): void {
    if (!mod || !mod.base) return;
    if (!Number.isFinite(k) || k <= 0) {
      logCmd("Scale factor must be greater than zero.");
      return;
    }
    const before = modTargets();
    if (!before.length) return;
    commitModify(before, before.map((e) => X.scaleEnt(e, mod!.base!.x, mod!.base!.y, k)));
    logCmd(`SCALE: ${before.length} object(s) scaled ×${k.toFixed(4)}`);
  }

  function finishMirrorAxis(p2: M.Pt): void {
    if (!mod || !mod.base) return;
    const src = modTargets();
    if (!src.length) return;
    const copies = src.map((e) => X.mirrorEnt(e, mod!.base!, p2));
    addEntities(copies);
    logCmd(`MIRROR: ${src.length} mirrored object(s) created.`);
    mod.stage = "eraseAsk";
    modGhost = null;
    logCmd("Erase source objects? [Yes/No] <N>: (type Y or N, Enter = No)");
    pendingYesNo = (yes) => {
      pendingYesNo = null;
      if (yes) {
        const doomed = modTargets();
        if (doomed.some((e) => isLayerLocked(e.layer))) {
          logCmd("LAYER: source objects are on a locked layer — unlock the layer to erase them.");
        } else {
          const keep = ents.filter((e) => !doomed.includes(e));
          pushUndoAct({ type: "delete", entities: doomed });
          markDirty();
          redoStack.length = 0;
          ents = keep;
          // 2D-21: see eraseSelected — never rebind the stashed model in-session.
          if (layoutI < 0 && !blockEdit) modelEnts = keep;
          sel.clear();
          selected = -1;
          rebuildIndex();
          showProps();
          logCmd(`MIRROR: ${doomed.length} source object(s) erased.`);
        }
      }
      const kind = mod?.kind;
      clearModState();
      setTool("select");
      draw();
      if (kind) logCmd("Command: _MIRROR completed");
    };
  }

  /** Live preview ghost for the active modify operation. */
  function updateModGhost(cur: M.Pt): void {
    if (!mod || !mod.base || mod.stage !== "second") {
      if (mod?.stage === "eraseAsk") modGhost = null;
      return;
    }
    const src = modTargets();
    const b = mod.base;
    switch (mod.kind) {
      case "move":
      case "copy":
      case "paste":
        modGhost = src.map((e) => X.translateEnt(e, cur.x - b.x, cur.y - b.y));
        break;
      case "rotate":
        modGhost = src.map((e) => X.rotateEnt(e, b.x, b.y, M.norm360Deg(b, cur)));
        break;
      case "mirror":
        modGhost = src.map((e) => X.mirrorEnt(e, b, cur));
        break;
      case "scale": {
        const refD = mod.ref ? Math.max(1e-9, Math.hypot(mod.ref.x - b.x, mod.ref.y - b.y)) : 1;
        const k = Math.hypot(cur.x - b.x, cur.y - b.y) / refD;
        modGhost = src.map((e) => X.scaleEnt(e, b.x, b.y, k));
        break;
      }
    }
  }

  /** Enter / right-click during a modify op. */
  function confirmModStep(): void {
    if (!mod) return;
    if (mod.stage === "select") {
      if (!sel.size) {
        logCmd(domT("0 found"));
        return;
      }
      mod.ghostOf = [...sel];
      mod.stage = "base";
      logCmd(`${sel.size} ${domT("found")}`);
      logCmd(modPrompt());
    } else if (mod.stage === "second" && (mod.kind === "copy" || mod.kind === "paste")) {
      const wasPaste = mod.kind === "paste";
      const placedCount = wasPaste ? mod.placedCount ?? 0 : 0;
      const placeLabel = mod.placeLabel ?? "PASTECLIP";
      const kind = mod.kind;
      clearModState();
      setTool("select");
      logCmd(`Command: _${wasPaste ? `${placeLabel} completed (${placedCount} object(s) placed)` : kind === "copy" ? "COPY completed" : kind.toUpperCase() + " completed"}`);
      draw();
    } else if (mod.stage === "eraseAsk") {
      const f = pendingYesNo;
      pendingYesNo = null;
      f?.(false);
    }
  }

  /** Cancels the active modify / offset operation (Esc). */
  function cancelModOp(): void {
    const had = !!mod || isModTool(tool) || tool === "offset";
    clearModState();
    if (had) {
      setTool("select");
      multipleMode = false; // pack
      logCmd(domT("*Cancel*"));
      draw();
    }
  }

  /* ── Cutting / staged pick tools (TRIM / EXTEND / BREAK / FILLET / CHAMFER /
     JOIN / STRETCH / ALIGN / MATCHLAYER) ── */
  type PickKind = "trim" | "extend" | "break" | "fillet" | "chamfer" | "join" | "stretch" | "align" | "matchlayer" | "lengthen" | "divide" | "measure" | "ddedit" | "layiso" | "layoff" | "laylck" | "layunlck" | "mleader" | "con2p" | "confix" | "txt2mtxt" | "explodetext" | "textfit" | "arctext" | "textmask" | "breakline" | "laymrg" | "laydel";
  interface PickOp {
    kind: PickKind;
    stage: "edges" | "targets" | "obj" | "p1" | "p2" | "win1" | "win2" | "base" | "second" | "src1" | "src2" | "dst1" | "dst2" | "newend" | "landing";
    edges: number[]; // cutting edges / boundary entities / join members
    obj: number; // BREAK: picked entity
    p1: M.Pt | null;
    win: { a: M.Pt; b: M.Pt } | null;
    base: M.Pt | null;
    src: [M.Pt, M.Pt] | null; // ALIGN source axis
    dst: [M.Pt, M.Pt] | null; // ALIGN destination axis
    srcLayer: string; // MATCHLAYER source layer
    /** LENGTHEN: which end the user grabbed (projection of the first pick). */
    nearEnd: "start" | "end";
    /** LENGTHEN: preset mode — "dyn" (default, two clicks) / "total" / "delta". */
    lenMode: "dyn" | "total" | "delta";
    /** LENGTHEN: preset length for total / delta modes. */
    lenVal: number;
    /** LENGTHEN dynamic: live ghost of the lengthened entity. */
    ghost: DxfEntity | null;
    /** MLEADER: landing end point (text goes there). */
    landing: M.Pt | null;
    /** FILLET / CHAMFER: world point where each object was picked (disambiguates corners / polyline segments). */
    pickPts: M.Pt[];
    /** CONSTRAINT: which one-shot constraint is being applied (see startConstraint). */
    con: string;
    /** CONSTRAINT: first picked entity (source of the relation). */
    conSrc: number;
  }
  let pick: PickOp | null = null;
  /**
   * FILLET / CHAMFER settings — ONE shared source of truth. The live values
   * below are initialised from the persisted store (FILLETRAD / CHAMFERD)
   * and every writer goes through applyFilletRadius / applyChamferDistances,
   * which update the live value AND the store together. Before A6 the
   * command-line setters wrote only the store while the tool read only
   * these locals, so FILLETRAD never changed the radius the tool used.
   */
  let filletR = getFilletRadiusStore(10);
  let chamferD: [number, number] = (() => {
    const [a, b] = getChamferDistStore();
    return a > 0 || b > 0 ? [a, b] : [5, 5];
  })();
  /** AutoCAD TRIMMODE (1 = trim, 0 = no trim) for FILLET / CHAMFER. */
  let trimMode = true;

  function applyFilletRadius(v: number): void {
    filletR = v;
    setFilletRadiusStore(v);
  }
  function applyChamferDistances(d1: number, d2: number): void {
    chamferD = [d1, d2];
    setChamferDistStore(d1, d2);
  }

  /**
   * FILLET / CHAMFER in-tool prompts (A6). These are pendingNumeric
   * handlers — the same machinery DIVIDE / MEASURE / OFFSET use: the user
   * types a value in the command line and Enter submits it, Esc cancels
   * the whole tool (resetDrawingSession clears pendingNumeric), and
   * clicking an object instead just proceeds with the current value, so
   * the default is preserved when the user picks the two entities
   * directly. Each handler re-arms itself: executeDrawingCommand clears
   * pendingNumeric before invoking it, so a handler that wants to stay
   * live must set it again.
   */
  function onFilletRadiusTyped(v: number): void {
    if (!Number.isFinite(v) || v < 0) {
      logCmd("Fillet radius must be ≥ 0.");
    } else {
      applyFilletRadius(v);
      logCmd(v === 0 ? "Fillet radius = 0 — corners will be trimmed square (no arc)." : `Fillet radius = ${fmt(v)}`);
    }
    pendingNumeric = onFilletRadiusTyped;
    showAcadPrompt();
  }
  function onChamferD2Typed(v: number): void {
    if (!Number.isFinite(v) || v <= 0) {
      logCmd("Chamfer distances must be greater than zero.");
    } else {
      applyChamferDistances(chamferD[0], v);
      logCmd(`Second chamfer distance = ${fmt(v)}`);
    }
    pendingNumeric = onChamferD1Typed;
    showAcadPrompt();
  }
  function onChamferD1Typed(v: number): void {
    if (!Number.isFinite(v) || v <= 0) {
      logCmd("Chamfer distances must be greater than zero.");
      pendingNumeric = onChamferD1Typed;
    } else {
      applyChamferDistances(v, chamferD[1]);
      logCmd(`First chamfer distance = ${fmt(v)} — specify second chamfer distance <${fmt(chamferD[1])}>:`);
      pendingNumeric = onChamferD2Typed;
    }
    showAcadPrompt();
  }
  function armFilletRadiusPrompt(): void {
    pendingNumeric = onFilletRadiusTyped;
    logCmd(`Specify fillet radius <${fmt(filletR)}>: (type a value + Enter, or pick the first object)`);
    showAcadPrompt();
  }
  function armChamferDistancePrompt(): void {
    pendingNumeric = onChamferD1Typed;
    logCmd(`Specify first chamfer distance <${fmt(chamferD[0])}>: (type a value + Enter, or pick the first object)`);
    showAcadPrompt();
  }
  function trimModeLabel(): string {
    return trimMode ? "Trim" : "No trim";
  }

  /**
   * In-tool option keywords while a FILLET / CHAMFER pick is active (A6):
   * R [value] re-prompts / sets the radius, D [d1 [d2]] re-prompts / sets
   * the distances, T toggles Trim, TRIM / NOTRIM set it explicitly. Returns
   * true when the entry was consumed here, so it never reaches the generic
   * command dispatcher — "T" must not start another tool mid-fillet.
   * Anything else returns false and dispatches normally.
   */
  function handleFilletChamferOption(trimmed: string): boolean {
    if (!pick || (pick.kind !== "fillet" && pick.kind !== "chamfer")) return false;
    const act = FC.parseFilletChamferOption(trimmed, pick.kind);
    switch (act.action) {
      case "none":
        return false;
      case "invalid":
        logCmd(act.message);
        showAcadPrompt();
        return true;
      case "promptRadius":
        armFilletRadiusPrompt();
        return true;
      case "setRadius":
        applyFilletRadius(act.value);
        logCmd(act.value === 0 ? "Fillet radius = 0 — corners will be trimmed square (no arc)." : `Fillet radius = ${fmt(act.value)}`);
        pendingNumeric = onFilletRadiusTyped;
        showAcadPrompt();
        return true;
      case "promptDistances":
        armChamferDistancePrompt();
        return true;
      case "setDistance1":
        applyChamferDistances(act.value, chamferD[1]);
        logCmd(`First chamfer distance = ${fmt(act.value)} — specify second chamfer distance <${fmt(chamferD[1])}>:`);
        pendingNumeric = onChamferD2Typed;
        showAcadPrompt();
        return true;
      case "setDistances":
        applyChamferDistances(act.d1, act.d2);
        logCmd(`Chamfer distances = ${fmt(act.d1)} and ${fmt(act.d2)}`);
        pendingNumeric = onChamferD1Typed;
        showAcadPrompt();
        return true;
      case "toggleTrim":
        trimMode = !trimMode;
        logCmd(`Trim mode: ${trimModeLabel()} — FILLET / CHAMFER will ${trimMode ? "trim" : "keep"} the originals.`);
        showAcadPrompt();
        return true;
      case "setTrim":
        trimMode = act.value;
        logCmd(`Trim mode: ${trimModeLabel()} — FILLET / CHAMFER will ${trimMode ? "trim" : "keep"} the originals.`);
        showAcadPrompt();
        return true;
      default:
        return false;
    }
  }

  /**
   * ARC in-tool options (A10), mirroring AutoCAD's ARC command: while the
   * ARC tool is active, C picks the centre (first, or after the start
   * point), E switches to start→end, and A / R / L take the included
   * angle, radius or chord length as a typed number (pendingNumeric, the
   * A6 pattern). Returns true when the input was consumed.
   */
  function handleArcOption(trimmed: string): boolean {
    if (tool !== "arc") return false;
    const k = trimmed.trim().toUpperCase();
    if (k === "C" || k === "CENTER") {
      if (pts.length >= 2) {
        logCmd("ARC: the centre is already fixed — press Esc to restart the arc.");
        showAcadPrompt();
        return true;
      }
      // No point yet: centre-first. One point picked: it is the start, so
      // the next pick is the centre.
      arcMode = pts.length === 0 ? "cse" : "sce";
      showAcadPrompt();
      return true;
    }
    if (k === "E" || k === "END") {
      if (pts.length === 0) {
        logCmd("ARC: pick the start point first, then E for start-end.");
        showAcadPrompt();
        return true;
      }
      arcMode = "sea";
      showAcadPrompt();
      return true;
    }
    if (k === "A" || k === "ANGLE") {
      if (arcMode !== "sea" && arcMode !== "csa") {
        logCmd("ARC: angle needs start-end (E) or centre-start (C) first.");
        showAcadPrompt();
        return true;
      }
      pendingNumeric = onArcAngleTyped;
      logCmd("Specify included angle:");
      showAcadPrompt();
      return true;
    }
    if (k === "R" || k === "RADIUS") {
      if (arcMode !== "sea") {
        logCmd("ARC: radius needs start-end (E) first.");
        showAcadPrompt();
        return true;
      }
      pendingNumeric = onArcRadiusTyped;
      logCmd("Specify radius:");
      showAcadPrompt();
      return true;
    }
    if (k === "L" || k === "LENGTH") {
      if (arcMode !== "csa") {
        logCmd("ARC: length needs centre-start (C) first.");
        showAcadPrompt();
        return true;
      }
      pendingNumeric = onArcLengthTyped;
      logCmd("Specify chord length:");
      showAcadPrompt();
      return true;
    }
    return false;
  }

  /**
   * PLINE in-tool options (A7): A = arc segment (3-point, through the
   * next two clicks), C = close in-tool, U = undo last point, W =
   * width (start, then end, for the next segment). Until now C fell
   * through to the CIRCLE command and the prompt's [Close/Undo] was a
   * lie — close only existed afterwards via PEDIT C / CLOSEPL.
   */
  function handlePolyOption(trimmed: string): boolean {
    if (tool !== "poly") return false;
    const k = trimmed.trim().toUpperCase();
    if (k === "C" || k === "CLOSE") {
      if (pts.length < 2) {
        logCmd("PLINE: need at least two points before Close.");
        showAcadPrompt();
        return true;
      }
      if (polyArcStage !== "off") {
        logCmd("PLINE: finish the arc segment first (pick its end point).");
        showAcadPrompt();
        return true;
      }
      finishMeasure(true);
      pts = [];
      setTool("select");
      logCmd("Command: PLINE closed.");
      return true;
    }
    if (k === "U" || k === "UNDO") {
      if (polyArcStage !== "off") {
        polyArcStage = "off";
        polyArcMid = null;
        logCmd("PLINE: arc cancelled.");
        showAcadPrompt();
        draw();
        return true;
      }
      if (pts.length === 0) {
        logCmd("PLINE: nothing to undo.");
        showAcadPrompt();
        return true;
      }
      pts.pop();
      polySegs.pop();
      logCmd("PLINE: last point undone.");
      showAcadPrompt();
      draw();
      return true;
    }
    if (k === "A" || k === "ARC") {
      if (pts.length < 1) {
        logCmd("PLINE: pick the start point first, then A for an arc segment.");
        showAcadPrompt();
        return true;
      }
      if (polyArcStage !== "off") {
        logCmd("PLINE: pick the arc's end point, or U to cancel the arc.");
        showAcadPrompt();
        return true;
      }
      polyArcStage = "mid";
      logCmd("PLINE: specify the arc's second point, then its end point.");
      showAcadPrompt();
      return true;
    }
    if (k === "W" || k === "WIDTH") {
      pendingNumeric = onPolyStartWidthTyped;
      logCmd("Specify starting width:");
      showAcadPrompt();
      return true;
    }
    return false;
  }

  /** PLINE width typed (W option): the starting width of the next segment. */
  function onPolyStartWidthTyped(v: number): void {
    if (tool !== "poly") return;
    if (!(v >= 0)) {
      logCmd("PLINE: width must be zero or greater.");
      showAcadPrompt();
      return;
    }
    polyNextW.start = v;
    pendingNumeric = onPolyEndWidthTyped;
    logCmd("Specify ending width:");
    showAcadPrompt();
  }

  /** PLINE width typed (W option): the ending width of the next segment. */
  function onPolyEndWidthTyped(v: number): void {
    if (tool !== "poly") return;
    if (!(v >= 0)) {
      logCmd("PLINE: width must be zero or greater.");
      showAcadPrompt();
      return;
    }
    polyNextW.end = v;
    logCmd(`${domT("PLINE: next segment width")} ${fmt(polyNextW.start)} → ${fmt(polyNextW.end)}.`);
    showAcadPrompt();
  }

  /**
   * RECTANG variants (2D-8): pendingNumeric handlers for the values the
   * option keywords arm. Each sets the persisted setting (chamfer and
   * fillet clear each other, like AutoCAD) and returns to the
   * first-corner prompt — the value applies to the rectangle being
   * drawn and to later RECT invocations until changed. A bare number
   * while the Area flow waits for its dimension is the length.
   */
  function onRectChamferD1Typed(v: number): void {
    if (tool !== "rect") return;
    if (!(v > 0)) {
      logCmd("RECT: chamfer distances must be greater than zero.");
      pendingNumeric = onRectChamferD1Typed;
      showAcadPrompt();
      return;
    }
    rectChamfer = { d1: v, d2: rectChamfer?.d2 ?? 0 };
    pendingNumeric = onRectChamferD2Typed;
    logCmd(`Specify second chamfer distance <${fmt(rectChamfer.d2)}>:`);
    showAcadPrompt();
  }
  function onRectChamferD2Typed(v: number): void {
    if (tool !== "rect") return;
    if (!(v > 0)) {
      logCmd("RECT: chamfer distances must be greater than zero.");
      pendingNumeric = onRectChamferD2Typed;
      showAcadPrompt();
      return;
    }
    rectChamfer = { d1: rectChamfer?.d1 ?? 0, d2: v };
    rectFillet = null;
    pendingNumeric = null;
    logCmd(`${domT("RECT: chamfer distances =")} ${fmt(rectChamfer.d1)} × ${fmt(rectChamfer.d2)}.`);
    showAcadPrompt();
  }
  function onRectFilletTyped(v: number): void {
    if (tool !== "rect") return;
    if (!(v >= 0)) {
      logCmd("RECT: fillet radius must be zero or greater.");
      pendingNumeric = onRectFilletTyped;
      showAcadPrompt();
      return;
    }
    rectFillet = v;
    rectChamfer = null;
    pendingNumeric = null;
    logCmd(v === 0 ? "RECT: fillet radius = 0 — square corners." : `RECT: fillet radius = ${fmt(v)}.`);
    showAcadPrompt();
  }
  function onRectElevationTyped(v: number): void {
    if (tool !== "rect") return;
    if (!Number.isFinite(v)) {
      logCmd("RECT: elevation must be a number.");
      pendingNumeric = onRectElevationTyped;
      showAcadPrompt();
      return;
    }
    rectElevation = v;
    pendingNumeric = null;
    logCmd(`${domT("RECT: elevation =")} ${fmt(v)}.`);
    showAcadPrompt();
  }
  function onRectThicknessTyped(v: number): void {
    if (tool !== "rect") return;
    if (!(v >= 0)) {
      logCmd("RECT: thickness must be zero or greater.");
      pendingNumeric = onRectThicknessTyped;
      showAcadPrompt();
      return;
    }
    rectThickness = v;
    pendingNumeric = null;
    logCmd(`${domT("RECT: thickness =")} ${fmt(v)}.`);
    showAcadPrompt();
  }
  function onRectWidthTyped(v: number): void {
    if (tool !== "rect") return;
    if (!(v >= 0)) {
      logCmd("RECT: line width must be zero or greater.");
      pendingNumeric = onRectWidthTyped;
      showAcadPrompt();
      return;
    }
    rectWidth = v;
    pendingNumeric = null;
    logCmd(v === 0 ? "RECT: line width = 0 — hairline." : `RECT: line width = ${fmt(v)}.`);
    showAcadPrompt();
  }
  function onRectAreaTyped(v: number): void {
    if (tool !== "rect") return;
    if (!(v > 0)) {
      logCmd("RECT: area must be greater than zero.");
      pendingNumeric = onRectAreaTyped;
      showAcadPrompt();
      return;
    }
    rectAreaPending = v;
    rectAreaAwaitingDim = true;
    pendingNumeric = onRectAreaLengthTyped;
    logCmd("Enter length of rectangle or [Width]:");
    showAcadPrompt();
  }
  function onRectAreaLengthTyped(v: number): void {
    if (tool !== "rect") return;
    if (!(v > 0)) {
      logCmd("RECT: length must be greater than zero.");
      pendingNumeric = onRectAreaLengthTyped;
      showAcadPrompt();
      return;
    }
    rectArea = { area: rectAreaPending, length: v };
    rectAreaAwaitingDim = false;
    pendingNumeric = null;
    logCmd(`${domT("RECT: rectangle area =")} ${fmt(rectArea.area)}, ${domT("length =")} ${fmt(v)} (${domT("width")} ${fmt(rectArea.area / v)}).`);
    showAcadPrompt();
  }
  function onRectAreaWidthTyped(v: number): void {
    if (tool !== "rect") return;
    if (!(v > 0)) {
      logCmd("RECT: width must be greater than zero.");
      pendingNumeric = onRectAreaWidthTyped;
      showAcadPrompt();
      return;
    }
    rectArea = { area: rectAreaPending, width: v };
    rectAreaAwaitingDim = false;
    pendingNumeric = null;
    logCmd(`${domT("RECT: rectangle area =")} ${fmt(rectArea.area)}, ${domT("width =")} ${fmt(v)} (${domT("length")} ${fmt(rectArea.area / v)}).`);
    showAcadPrompt();
  }

  /**
   * In-tool option keywords while RECTANG waits for its first corner
   * (2D-8): C = chamfer, E = elevation, F = fillet, T = thickness,
   * W = width, A = area — the AutoCAD option keys, plus the full words
   * and inline values ("F 5", "C 6 4"). Returns true when the entry was
   * consumed here, so it never reaches the generic command dispatcher —
   * "C" must not start CIRCLE mid-rectangle. Anything else returns
   * false and dispatches normally.
   */
  function handleRectOption(trimmed: string): boolean {
    if (tool !== "rect") return false;
    if (rectAreaAwaitingDim) {
      const k = trimmed.trim().toUpperCase();
      if (k === "W" || k === "WIDTH") {
        pendingNumeric = onRectAreaWidthTyped;
        logCmd("Enter width of rectangle:");
        showAcadPrompt();
        return true;
      }
      // A bare number is consumed by pendingNumeric
      // (onRectAreaLengthTyped) before this runs.
      logCmd("RECT Area: enter a length for the rectangle, or W for width.");
      showAcadPrompt();
      return true;
    }
    if (pts.length !== 0) return false;
    const act = Rect.parseRectOption(trimmed);
    switch (act.action) {
      case "none":
        return false;
      case "invalid":
        logCmd(act.message);
        showAcadPrompt();
        return true;
      case "promptChamfer":
        pendingNumeric = onRectChamferD1Typed;
        logCmd(`Specify first chamfer distance <${fmt(rectChamfer?.d1 ?? 0)}>: (type a value + Enter)`);
        showAcadPrompt();
        return true;
      case "setChamfer1":
        rectChamfer = { d1: act.value, d2: rectChamfer?.d2 ?? 0 };
        pendingNumeric = onRectChamferD2Typed;
        logCmd(`Specify second chamfer distance <${fmt(rectChamfer.d2)}>:`);
        showAcadPrompt();
        return true;
      case "setChamfer":
        rectChamfer = { d1: act.d1, d2: act.d2 };
        rectFillet = null;
        logCmd(`${domT("RECT: chamfer distances =")} ${fmt(act.d1)} × ${fmt(act.d2)}.`);
        showAcadPrompt();
        return true;
      case "promptFillet":
        pendingNumeric = onRectFilletTyped;
        logCmd(`Specify fillet radius <${fmt(rectFillet ?? 0)}>: (type a value + Enter)`);
        showAcadPrompt();
        return true;
      case "setFillet":
        rectFillet = act.value;
        rectChamfer = null;
        logCmd(act.value === 0 ? "RECT: fillet radius = 0 — square corners." : `RECT: fillet radius = ${fmt(act.value)}.`);
        showAcadPrompt();
        return true;
      case "promptElevation":
        pendingNumeric = onRectElevationTyped;
        logCmd(`Specify elevation <${fmt(rectElevation)}>: (type a value + Enter)`);
        showAcadPrompt();
        return true;
      case "setElevation":
        rectElevation = act.value;
        logCmd(`${domT("RECT: elevation =")} ${fmt(act.value)}.`);
        showAcadPrompt();
        return true;
      case "promptThickness":
        pendingNumeric = onRectThicknessTyped;
        logCmd(`Specify thickness <${fmt(rectThickness)}>: (type a value + Enter)`);
        showAcadPrompt();
        return true;
      case "setThickness":
        rectThickness = act.value;
        logCmd(`${domT("RECT: thickness =")} ${fmt(act.value)}.`);
        showAcadPrompt();
        return true;
      case "promptWidth":
        pendingNumeric = onRectWidthTyped;
        logCmd(`Specify line width <${fmt(rectWidth)}>: (type a value + Enter)`);
        showAcadPrompt();
        return true;
      case "setWidth":
        rectWidth = act.value;
        logCmd(act.value === 0 ? "RECT: line width = 0 — hairline." : `RECT: line width = ${fmt(act.value)}.`);
        showAcadPrompt();
        return true;
      case "promptArea":
        pendingNumeric = onRectAreaTyped;
        logCmd("Enter area of rectangle in current units:");
        showAcadPrompt();
        return true;
      case "setArea":
        rectAreaPending = act.value;
        rectAreaAwaitingDim = true;
        pendingNumeric = onRectAreaLengthTyped;
        logCmd("Enter length of rectangle or [Width]:");
        showAcadPrompt();
        return true;
    }
  }

  /** Tessellated points of the polyline being drawn, with the rubber-band segment to the cursor. */
  function polyPreviewPoints(cur: M.Pt | null): M.Pt[] {
    const base = Poly.displayPoints({
      type: "LWPOLYLINE",
      layer: currentLayer,
      points: pts,
      bulges: polySegs.map((s) => s.bulge),
      closed: false,
    } as Poly.PolylineEntity);
    if (!cur || !pts.length) return base;
    const last = pts[pts.length - 1];
    // The rubber-band segment: an arc when the A option is waiting for
    // its end point, a straight segment otherwise.
    if (polyArcStage === "end" && polyArcMid) {
      const bulge = Poly.arcSegmentBulge(last, polyArcMid, cur);
      if (bulge) {
        const arcPts = Poly.displayPoints({
          type: "LWPOLYLINE",
          layer: currentLayer,
          points: [last, cur],
          bulges: [bulge],
          closed: false,
        } as Poly.PolylineEntity);
        return [...base, ...arcPts.slice(1)];
      }
    }
    return [...base, { ...cur }];
  }

  /** ARC angle typed (start-end or centre-start flow): build and place the arc. */
  function onArcAngleTyped(v: number): void {
    if (arcMode === "sea" && pts.length === 2) {
      const def = Ann.arcFromStartEndAngle(pts[0], pts[1], v);
      if (def) {
        addDraftEntity({ type: "ARC", layer: currentLayer, ...newObjectProps(), center: def.center, radius: def.radius, startAngle: def.startAngle, endAngle: def.endAngle });
        logCmd(`Arc added (start-end-angle ${fmt(v)}°): R=${fmt(def.radius)}`);
      } else logCmd("ARC: angle must be between 0° and 360° (exclusive), and the points must differ.");
    } else if (arcMode === "csa" && pts.length === 2) {
      const def = Ann.arcFromCenterStartAngle(pts[0], pts[1], v);
      if (def) {
        addDraftEntity({ type: "ARC", layer: currentLayer, ...newObjectProps(), center: def.center, radius: def.radius, startAngle: def.startAngle, endAngle: def.endAngle });
        logCmd(`Arc added (centre-start-angle ${fmt(v)}°): R=${fmt(def.radius)}`);
      } else logCmd("ARC: angle must be between 0° and 360° (exclusive), and the start must differ from the centre.");
    } else {
      logCmd("ARC: angle needs two points first.");
    }
    pts = [];
    showAcadPrompt();
  }

  /** ARC radius typed (start-end flow): build and place the arc. */
  function onArcRadiusTyped(v: number): void {
    if (arcMode === "sea" && pts.length === 2) {
      const def = Ann.arcFromStartEndRadius(pts[0], pts[1], v);
      if (def) {
        addDraftEntity({ type: "ARC", layer: currentLayer, ...newObjectProps(), center: def.center, radius: def.radius, startAngle: def.startAngle, endAngle: def.endAngle });
        logCmd(`Arc added (start-end-radius ${fmt(v)}): R=${fmt(def.radius)}`);
      } else logCmd("ARC: |radius| must be at least half the start-end distance.");
    } else {
      logCmd("ARC: radius needs start-end (E) and two points first.");
    }
    pts = [];
    showAcadPrompt();
  }

  /** ARC chord length typed (centre-start flow): build and place the arc. */
  function onArcLengthTyped(v: number): void {
    if (arcMode === "csa" && pts.length === 2) {
      const def = Ann.arcFromCenterStartLength(pts[0], pts[1], v);
      if (def) {
        addDraftEntity({ type: "ARC", layer: currentLayer, ...newObjectProps(), center: def.center, radius: def.radius, startAngle: def.startAngle, endAngle: def.endAngle });
        logCmd(`Arc added (centre-start-length ${fmt(v)}): R=${fmt(def.radius)}`);
      } else logCmd("ARC: chord length must be positive and no longer than the diameter.");
    } else {
      logCmd("ARC: length needs centre-start (C) and two points first.");
    }
    pts = [];
    showAcadPrompt();
  }

  let polySides = 6;
  let tableDims = { rows: 3, cols: 4 };
  /** Named views: name → view snapshot (VIEW S / VIEW R). */
  const namedViews = new Map<string, M.View>();
  /** Layer state snapshots: name → full per-layer property set + current layer (LAYERSTATE S / R, A16). */
  const layerStates = new Map<string, LayerMgr.LayerStateSnapshot>();

  const isPickTool = (t: Tool): t is PickKind =>
    t === "trim" || t === "extend" || t === "break" || t === "fillet" || t === "chamfer" ||
    t === "join" || t === "stretch" || t === "align" || t === "matchlayer" ||
    t === "lengthen" || t === "divide" || t === "measure" || t === "ddedit" ||
    t === "layiso" || t === "layoff" || t === "laylck" || t === "layunlck" || t === "mleader" ||
    t === "con2p" || t === "confix" || t === "txt2mtxt" || t === "explodetext" || t === "textfit" ||
    t === "arctext" || t === "textmask" || t === "breakline" || t === "laymrg" || t === "laydel";

  function clearPickState(): void {
    pick = null;
    pendingNumeric = null;
    pendingText = null;
  }

  function pickPrompt(): string {
    if (!pick) return "";
    switch (pick.kind) {
      case "trim":
        return pick.stage === "edges" ? "Select cutting edges: (click · Enter / right-click to cut)" : "Select object to trim:";
      case "extend":
        return pick.stage === "edges" ? "Select boundary edges: (click · Enter / right-click to extend)" : "Select object to extend:";
      case "break":
        return pick.stage === "obj" ? "Select object:" : "Specify second break point:";
      case "fillet":
        return pick.edges.length === 0
          ? `Select first object or [Radius/Trim]: (R ${fmt(filletR)} · ${trimModeLabel()})`
          : `Select second object or [Radius/Trim]: (R ${fmt(filletR)} · ${trimModeLabel()})`;
      case "chamfer":
        return pick.edges.length === 0
          ? `Select first object or [Distance/Trim]: (${fmt(chamferD[0])} × ${fmt(chamferD[1])} · ${trimModeLabel()})`
          : `Select second object or [Distance/Trim]: (${fmt(chamferD[0])} × ${fmt(chamferD[1])} · ${trimModeLabel()})`;
      case "join":
        return "Select objects to join: (click · Enter / right-click to join)";
      case "stretch":
        return pick.stage === "win1" ? "Specify first corner of crossing window:" : pick.stage === "win2" ? "Specify opposite corner:" : pick.stage === "base" ? "Specify base point:" : "Specify second point:";
      case "align":
        return pick.stage === "src1" ? "Specify first source point:" : pick.stage === "src2" ? "Specify second source point:" : pick.stage === "dst1" ? "Specify first destination point:" : "Specify second destination point:";
      case "matchlayer":
        return pick.stage === "edges" ? "Select the source object:" : "Select destination objects: (Esc to finish)";
      case "lengthen":
        return pick.stage === "obj"
          ? pick.lenMode === "dyn"
            ? "Select an object or specify total length: (click near the end to stretch)"
            : "Select an object to lengthen:"
          : "Specify new end point (stretches along the object's direction):";
      case "divide":
        return "Select a line, arc or polyline to divide:";
      case "measure":
        return "Select a line, arc or polyline to measure:";
      case "ddedit":
        return "Select a text object to edit:";
      case "layiso":
      case "layoff":
      case "laylck":
      case "layunlck":
        return "Select an object on the target layer:";
      case "mleader":
        return pick.stage === "obj" ? "Specify leader arrowhead location:" : pick.stage === "landing" ? "Specify leader landing end:" : "Enter leader text: (type in the command line, empty Enter = cancel)";
      case "con2p":
        return pick.stage === "obj"
          ? pick.con === "dcradius" || pick.con === "dcdiameter"
            ? "Select a circle or arc:"
            : pick.con === "dclinear"
              ? "Select a line to dimension:"
              : "Select first object:"
          : "Select second object:";
      case "confix":
        return "Select objects to fix / unfix:";
      case "txt2mtxt":
        return "Select single-line text objects: (click · Enter / right-click to end)";
      case "explodetext":
        return "Select MTEXT objects to explode:";
      case "textmask":
        return "Select text objects to toggle the mask:";
      case "laymrg":
        return pick.stage === "obj" ? "Select the source object (its layer is merged away):" : "Select an object on the destination layer:";
      case "laydel":
        return "Select an object on the layer to delete:";
      case "textfit":
        return pick.stage === "obj" ? "Select a text object to fit:" : "Specify the end point the text should span to:";
      case "arctext":
        return "Select an arc or circle for the text to follow:";
      case "breakline":
        return pick.stage === "p1" ? "Specify first point of the break line:" : "Specify second point:";
    }
  }

  function startPick(kind: PickKind): void {
    clearModState();
    const twoStage = kind === "trim" || kind === "extend" || kind === "matchlayer" || kind === "laymrg";
    const firstStage: PickOp["stage"] =
      twoStage ? "edges"
      : kind === "break" || kind === "textfit" || kind === "arctext" ? "obj"
      : kind === "stretch" ? "win1"
      : kind === "align" ? "src1"
      : kind === "mleader" || kind === "con2p" ? "obj"
      : kind === "breakline" ? "p1"
      : "targets";
    pick = {
      kind,
      stage: firstStage,
      edges: [],
      obj: -1,
      p1: null,
      win: null,
      base: null,
      src: null,
      dst: null,
      srcLayer: "",
      nearEnd: "end",
      lenMode: "dyn",
      lenVal: 0,
      ghost: null,
      landing: null,
      pickPts: [],
      con: "",
      conSrc: -1,
    };
    // laymrg reuses the "edges" stage for the source-layer pick
    if (kind === "laymrg") pick.stage = "obj";
    // FILLET / CHAMFER prompt in-tool for the radius / distances (A6): the
    // prompt is armed as a pendingNumeric handler, so typing a value + Enter
    // sets it and Esc cancels the tool — while clicking an object straight
    // away keeps the current value (the default is preserved).
    if (kind === "fillet") {
      logCmd(`Current fillet radius = ${fmt(filletR)} · ${trimModeLabel()} — type a radius + Enter, R to re-prompt, T to toggle Trim, or pick the first object.`);
      pendingNumeric = onFilletRadiusTyped;
    }
    if (kind === "chamfer") {
      logCmd(`Current chamfer distances = ${fmt(chamferD[0])} and ${fmt(chamferD[1])} · ${trimModeLabel()} — type d1 + Enter, then d2 + Enter, D to re-prompt, T to toggle Trim, or pick the first object.`);
      pendingNumeric = onChamferD1Typed;
    }
    logCmd(pickPrompt());
  }

  /** Arm a one-shot parametric constraint (Parametric tab + command line). */
  function startConstraint(con: string): void {
    setTool("con2p");
    if (pick) {
      pick.con = con;
      logCmd(pickPrompt());
    }
  }

  /* ── Parametric / Express / Collaborate command bodies (shared by the
     ribbon buttons and the command-line dispatcher) ── */
  function runAutoConstrain(): void {
    if (!ents.length) {
      logCmd("AUTOCONSTRAIN: the drawing is empty.");
      return;
    }
    const before = [...ents];
    const res = P.autoConstrain(before, (10 / view.scale) * 2);
    if (!res.fixed) {
      logCmd("AUTOCONSTRAIN: no near-miss relations found within tolerance.");
      return;
    }
    commitReplace(before, res.entities);
    logCmd(`AUTOCONSTRAIN: ${res.fixed} constraint(s) applied within tolerance.`);
    for (const a of res.applied.slice(0, 6)) logCmd(`  · ${a}`);
    if (res.applied.length > 6) logCmd(`  … +${res.applied.length - 6} more`);
    draw();
  }
  function toggleConBar(): void {
    conBarOn = !conBarOn;
    logCmd(`CONSTRAINTBAR: ${conBarOn ? "on — FIX markers shown" : "off"}`);
    draw();
  }
  function unfixAll(): void {
    const n = fixedEnts.size;
    fixedEnts.clear();
    logCmd(`DELCONSTRAINT: removed FIX from ${n} object(s).`);
    draw();
  }
  function runFlatten(): void {
    if (!ents.length) {
      logCmd("FLATTEN: the drawing is empty.");
      return;
    }
    const before = [...ents];
    const after = before.map((e) => P.flattenEnt(e) ?? e);
    const n = after.filter((e, i) => e !== before[i]).length;
    if (!n) {
      logCmd("FLATTEN: everything is already at Z = 0.");
      return;
    }
    commitReplace(before, after);
    logCmd(`FLATTEN: ${n} object(s) moved to Z = 0 (Elevation 0).`);
    draw();
  }
  function runLayFrz(): void {
    if (!doc || !sel.size) {
      logCmd("LAYFRZ: select object(s) first, then run LAYFRZ to freeze their layers.");
      return;
    }
    const names = new Set([...sel].map((i) => ents[i]?.layer).filter((n): n is string => !!n));
    for (const l of doc.layers) if (names.has(l.name)) l.frozen = true;
    for (const n of names) hidden.add(n);
    logCmd(`LAYFRZ: froze ${names.size} layer(s): ${[...names].join(", ")}`);
    draw();
  }
  function runLayThw(): void {
    if (!doc) return;
    let n = 0;
    for (const l of doc.layers) if (l.frozen) { l.frozen = false; n++; }
    if (n) {
      hidden.clear();
      for (const l of doc.layers) if (l.off) hidden.add(l.name);
    }
    logCmd(`LAYTHW: thawed ${n} layer(s).`);
    draw();
  }
  function publishAll(): void {
    const all = [...ribbonEngines.keys()];
    if (!all.length) {
      logCmd("PUBLISH: no open drawings.");
      return;
    }
    let n = 0;
    for (const eng of all) {
      try {
        if (eng.isDirty()) {
          eng.saveDwg();
          n++;
        }
      } catch { /* a drawing that cannot save is skipped */ }
    }
    logCmd(`PUBLISH: ${n} of ${all.length} open drawing(s) written to DWG${n < all.length ? " (clean drawings skipped)" : ""}.`);
  }
  function shareView(): void {
    cv.toBlob((blob) => {
      if (blob) download(blob, `${name || "drawing"}-view.png`);
    }, "image/png");
    logCmd("SHAREVIEW: current view exported as PNG — attach it to your CDE share or email.");
  }

  const pickTargets = (): DxfEntity[] => (pick?.edges ?? []).map((i) => ents[i]).filter((e): e is DxfEntity => !!e);

  /** First/last point of the drawable span of a LINEAR entity (LENGTHEN end detection). */
  function spanEnd(e: DxfEntity, isStart: boolean): M.Pt | null {
    switch (e.type) {
      case "LINE":
        return isStart ? e.start : e.end;
      case "ARC": {
        const a = isStart ? e.startAngle : e.endAngle;
        return { x: e.center.x + e.radius * Math.cos((a * Math.PI) / 180), y: e.center.y + e.radius * Math.sin((a * Math.PI) / 180) };
      }
      case "LWPOLYLINE":
        return e.closed || !e.points.length ? null : isStart ? e.points[0] : e.points[e.points.length - 1];
      default:
        return null;
    }
  }

  /** Commits the staged FILLET / CHAMFER between two picked entities (LINE, ARC or a picked LWPOLYLINE segment). */
  function commitFilletChamfer(a: DxfEntity, b: DxfEntity): void {
    if (!pick) return;
    const pk = pick;
    const fail = (msg: string): void => {
      logCmd(msg);
      pk.stage = "targets";
      pk.edges = [];
      pk.pickPts = [];
      logCmd(pickPrompt());
    };
    // commitReplace would refuse a locked-layer / fixed object after
    // logging; fail fast here so no success message is ever printed for a
    // commit that did not happen. (Locked-layer picks are already gated by
    // `pickable`, but a fixed object can still be picked.)
    for (const e of [a, b]) {
      if (fixedEnts.has(e)) {
        fail("CONSTRAINT: a fixed object is in the selection (FIX). Run UNFIX on it to allow edits.");
        return;
      }
      if (isLayerLocked(e.layer)) {
        fail("LAYER: an object is on a locked layer — unlock the layer to edit it.");
        return;
      }
    }
    const operandOf = (e: DxfEntity, pickPt: M.Pt | undefined): FC.FilletOperand => {
      const fallback: M.Pt =
        e.type === "LINE"
          ? { x: (e.start.x + e.end.x) / 2, y: (e.start.y + e.end.y) / 2 }
          : e.type === "ARC"
            ? { x: e.center.x + e.radius * Math.cos((((e.startAngle + e.endAngle) / 2) * Math.PI) / 180), y: e.center.y + e.radius * Math.sin((((e.startAngle + e.endAngle) / 2) * Math.PI) / 180) }
            : e.type === "LWPOLYLINE" && e.points.length
              ? { ...e.points[0] }
              : { x: 0, y: 0 };
      const at = pickPt ?? fallback;
      if (e.type === "LWPOLYLINE") {
        return { entity: e, pick: at, segmentIndex: FC.nearestPolylineSegment(e.points, at, !!e.closed).index };
      }
      return { entity: e, pick: at };
    };
    // A7: a bulged polyline cannot be filleted on its chord — the fillet
    // would be placed against the straight line while the arc stays, and
    // the trim would move a vertex under a stale bulge. Expand bulged
    // operands first (the segment index above is then computed on the
    // tessellation, against the drawn geometry); the expansion folds
    // into this same undo step — the commit below replaces the ORIGINAL
    // entities, so one UNDO restores the bulged polyline.
    const expandOperand = (e: DxfEntity): DxfEntity =>
      e.type === "LWPOLYLINE" && e.bulges?.some((x) => x) ? Poly.expandPolylineBulges(e) : e;
    const aX = expandOperand(a);
    const bX = expandOperand(b);
    const res =
      pk.kind === "fillet"
        ? FC.filletEntities(operandOf(aX, pk.pickPts[0]), operandOf(bX, pk.pickPts[1]), filletR, { trim: trimMode })
        : FC.chamferEntities(operandOf(aX, pk.pickPts[0]), operandOf(bX, pk.pickPts[1]), chamferD[0], chamferD[1], { trim: trimMode });
    if (!res.ok) {
      fail(res.reason);
      return;
    }
    commitReplace(
      res.before.map((e) => (e === aX ? a : e === bX ? b : e)),
      res.after,
    );
    if (pk.kind === "fillet") {
      logCmd(
        res.addedKind === null
          ? `FILLET: R = 0 — ${res.before.length} object(s) trimmed square to the corner (no arc).`
          : trimMode
            ? `FILLET: R = ${fmt(filletR)} — ${res.before.length} object(s) trimmed, 1 arc added.`
            : `FILLET: R = ${fmt(filletR)} — ${res.before.length} object(s) kept full length (No trim), 1 arc added.`,
      );
    } else {
      logCmd(
        trimMode
          ? `CHAMFER: ${fmt(chamferD[0])} × ${fmt(chamferD[1])} — ${res.before.length} object(s) trimmed, 1 bevel added.`
          : `CHAMFER: ${fmt(chamferD[0])} × ${fmt(chamferD[1])} — ${res.before.length} object(s) kept full length (No trim), 1 bevel added.`,
      );
    }
    clearPickState();
    setTool("select");
    draw();
  }

  /** Central staged-pick pointer-down handler. Returns true when consumed. */
  /* ── Layer rename / delete shared by LAYREN, LAYDEL and the Layer
   * Properties Manager (A16). The pure rules live in cad-layer-manager;
   * these helpers own the undo action, the live-list rebind (ents /
   * modelEnts — see saveDxf: doc.entities goes stale after rebind) and
   * the selection/index refresh. Deleting refuses layer "0" and the
   * current layer (AutoCAD refuses both) — the old LAYDEL pick path
   * did not guard them, so a pick on the current layer silently left
   * currentLayer pointing at a deleted layer. */
  function deleteLayerByName(name: string): boolean {
    if (!doc) return false;
    const res = LayerMgr.deleteLayer(doc, name, currentLayer);
    if (!res.ok) {
      logCmd(`LAYER: cannot delete — ${res.reason}`);
      status(`Cannot delete layer: ${res.reason}`);
      return false;
    }
    const doomed = res.deleted;
    const keep = ents.filter((e) => !doomed.includes(e));
    pushUndoAct({ type: "delete", entities: doomed });
    markDirty();
    redoStack.length = 0;
    ents = keep;
    // 2D-21: see eraseSelected — never rebind the stashed model in-session.
    if (layoutI < 0 && !blockEdit) modelEnts = keep;
    hidden.delete(name);
    sel.clear();
    selected = -1;
    refreshSelCount(); // 2D-32: deleteLayerByName does not call showProps()
    rebuildIndex();
    logCmd(`LAYER: deleted layer "${name}" and ${doomed.length} object(s).`);
    return true;
  }

  /** Rename via prompt flow; returns false when refused or cancelled. */
  async function renameLayerByName(oldName: string, newName?: string): Promise<boolean> {
    if (!doc) return false;
    const target = newName ?? (await promptLine("Rename layer", "New name", oldName));
    if (target == null) return false;
    const res = LayerMgr.renameLayer(doc, oldName, target, currentLayer, hidden);
    if (!res.ok) {
      logCmd(`LAYER: cannot rename — ${res.reason}`);
      status(`Cannot rename layer: ${res.reason}`);
      return false;
    }
    currentLayer = res.current;
    for (const snap of layerVisStack) {
      const i = snap.indexOf(oldName);
      if (i >= 0) snap[i] = target.trim();
    }
    markDirty();
    scheduleSessionSave();
    logCmd(`LAYER: renamed "${oldName}" to "${target.trim()}".`);
    return true;
  }

  // ── 2D-7: editable TABLE cells ──────────────────────────────────────
  /** The table the row/column/style commands act on: the first selected
   * TABLE, or the drawing's only TABLE when there is exactly one. */
  function selectedTable(): { index: number; entity: Extract<DxfEntity, { type: "TABLE" }> } | null {
    for (const i of [...sel]) {
      const e = ents[i];
      if (e?.type === "TABLE") return { index: i, entity: e };
    }
    const all = ents.map((e, i) => ({ index: i, entity: e })).filter((x) => x.entity.type === "TABLE");
    return all.length === 1 ? (all[0] as { index: number; entity: Extract<DxfEntity, { type: "TABLE" }> }) : null;
  }

  /** Prompt for a cell's new text on the command line (the DDEDIT pattern:
   * empty Enter keeps the existing text, Esc cancels), then commit it. */
  function promptTableCellEdit(i: number, row: number, col: number): void {
    const e = ents[i];
    if (!e || e.type !== "TABLE") return;
    const cur = e.cells[row]?.[col] ?? "";
    if (pick) pick.obj = i;
    setSel([i]);
    logCmd(`Table cell ${row + 1},${col + 1}: ${cur || "(empty)"}`);
    logCmd("Enter new text: (empty Enter keeps the existing text, Esc cancels)");
    pendingText = (s) => {
      pendingText = null;
      // The captured entity, not the live index: the table may have been
      // edited or deleted while the prompt was open.
      const ent = ents[i];
      if (!ent || ent !== e || ent.type !== "TABLE" || !s) {
        logCmd("TABLEEDIT: cell unchanged.");
      } else {
        commitModify([ent], [setCellText(ent, row, col, s)]);
        logCmd(`TABLEEDIT: cell ${row + 1},${col + 1} updated.`);
      }
      clearPickState();
      setTool("select");
      draw();
    };
  }

  /** Edit the cell under a pick point (DDEDIT / double-click entry point). */
  function editTableCell(i: number, wp: M.Pt): boolean {
    const e = ents[i];
    if (!e || e.type !== "TABLE") return false;
    const cell = cellAt(e, wp.x, wp.y);
    if (!cell) {
      logCmd("TABLEEDIT: pick inside the table.");
      return true;
    }
    promptTableCellEdit(i, cell.row, cell.col);
    return true;
  }

  function onPickClick(wp: M.Pt): boolean {
    if (!pick) return false;
    // Layer-state tools (LAYISO / LAYOFF / LAYLCK / LAYUNLCK) act on the layer,
    // not the object, so they must still pick entities on locked layers —
    // LAYUNLCK could never unlock anything otherwise. Every other pick tool
    // edits its target, so locked-layer entities are unpickable for it.
    const layerStatePick =
      pick.kind === "layiso" || pick.kind === "layoff" || pick.kind === "laylck" || pick.kind === "layunlck";
    const hit = idx ? M.pickEntity(idx, ents, wp.x, wp.y, 10 / view.scale, layerStatePick ? visible : pickable) : -1;
    const eps = 10 / view.scale;

    switch (pick.kind) {
      case "trim":
      case "extend": {
        if (pick.stage === "edges") {
          if (hit < 0) {
            logCmd(domT("0 found"));
            return true;
          }
          if (!pick.edges.includes(hit)) pick.edges.push(hit);
          setSel([hit], true);
          logCmd(`${domT("1 found")} (${pick.edges.length} ${domT("total")})`);
          return true;
        }
        if (hit < 0) {
          logCmd(domT("0 found"));
          return true;
        }
        const e = ents[hit];
        const cutters = pickTargets().filter((c) => c !== e);
        if (pick.kind === "trim") {
          const pieces = X.trimEntity(e, wp, cutters, eps);
          if (!pieces.length) logCmd("Object cannot be trimmed — no cutting edge crosses it.");
          else {
            commitReplace([e], pieces);
            logCmd(`TRIM: ${pieces.length} piece(s) kept.`);
          }
        } else {
          const out = X.extendEntity(e, wp, cutters, eps);
          if (!out) logCmd("Object cannot be extended to those boundaries.");
          else {
            commitReplace([e], [out]);
            logCmd("EXTEND: endpoint stretched to the boundary.");
          }
        }
        return true;
      }
      case "break": {
        if (pick.stage === "obj") {
          if (hit < 0) {
            logCmd(domT("0 found"));
            return true;
          }
          pick.obj = hit;
          pick.p1 = { x: wp.x, y: wp.y };
          setSel([hit]);
          pick.stage = "p2";
          logCmd("Specify second break point:");
          return true;
        }
        const e = ents[pick.obj];
        if (!e || !pick.p1) return true;
        const pieces = X.breakEntity(e, pick.p1, wp);
        if (!pieces) logCmd("Nothing to break between those points.");
        else {
          commitReplace([e], pieces);
          logCmd(`BREAK: ${pieces.length} piece(s) kept.`);
        }
        clearPickState();
        setTool("select");
        draw();
        return true;
      }
      case "fillet":
      case "chamfer": {
        if (hit < 0) {
          logCmd(domT("0 found"));
          return true;
        }
        pick.edges.push(hit);
        pick.pickPts.push({ x: wp.x, y: wp.y });
        setSel([hit], true);
        if (pick.edges.length === 1) {
          pick.stage = "targets";
          logCmd(pickPrompt());
        } else commitFilletChamfer(ents[pick.edges[0]], ents[pick.edges[1]]);
        return true;
      }
      case "join": {
        if (hit < 0) {
          logCmd(domT("0 found"));
          return true;
        }
        if (!pick.edges.includes(hit)) {
          pick.edges.push(hit);
          setSel([hit], true);
          logCmd(`${domT("1 found")} (${pick.edges.length} ${domT("total")})`);
        }
        return true;
      }
      case "stretch": {
        switch (pick.stage) {
          case "win1":
            pick.win = { a: { x: wp.x, y: wp.y }, b: wp };
            pick.stage = "win2";
            logCmd(pickPrompt());
            return true;
          case "win2": {
            if (!pick.win) return true;
            const a = pick.win.a;
            const rect = M.rectOf(a, wp);
            if (idx) {
              const crossing = M.selectInRect(idx, ents, rect, "crossing", pickable);
              pick.edges = crossing;
              setSel(crossing);
              logCmd(`${crossing.length} object(s) cross the window.`);
            }
            pick.win = { a: rect.minX === a.x && rect.minY === a.y ? a : a, b: wp };
            // remember the window rect corners for the vertex test
            (pick as PickOp & { rect?: { minX: number; minY: number; maxX: number; maxY: number } }).rect = rect;
            pick.base = { x: wp.x, y: wp.y };
            pick.stage = "base";
            logCmd(pickPrompt());
            return true;
          }
          case "base":
            pick.base = { x: wp.x, y: wp.y };
            pick.stage = "second";
            logCmd(pickPrompt());
            return true;
          case "second": {
            if (!pick.base) return true;
            const dp = { x: wp.x - pick.base.x, y: wp.y - pick.base.y };
            const rect = (pick as PickOp & { rect?: { minX: number; minY: number; maxX: number; maxY: number } }).rect;
            const before = pickTargets();
            if (before.length && rect) {
              const after = X.stretchEnts(before, rect, dp);
              commitModify(before, after);
              logCmd(`STRETCH: ${before.length} object(s) stretched by ${fmt(Math.hypot(dp.x, dp.y))}`);
            }
            clearPickState();
            setTool("select");
            draw();
            return true;
          }
          default:
            return true;
        }
      }
      case "align": {
        const pt = { x: wp.x, y: wp.y };
        if (pick.stage === "src1") {
          pick.src = [pt, pt];
          pick.stage = "src2";
        } else if (pick.stage === "src2") {
          pick.src![1] = pt;
          pick.stage = "dst1";
        } else if (pick.stage === "dst1") {
          pick.dst = [pt, pt];
          pick.stage = "dst2";
        } else if (pick.stage === "dst2") {
          pick.dst![1] = pt;
          if (!sel.size) logCmd("ALIGN: select objects first, then run ALIGN.");
          else if (pick.src && pick.dst) {
            const before = [...sel].map((i) => ents[i]).filter((e): e is DxfEntity => !!e);
            const ang = M.norm360Deg(pick.dst[0], pick.dst[1]) - M.norm360Deg(pick.src[0], pick.src[1]);
            const d1 = pick.dst[0],
              s1 = pick.src[0];
            const after = before.map((e) => X.translateEnt(X.rotateEnt(e, s1.x, s1.y, ang), d1.x - s1.x, d1.y - s1.y));
            commitModify(before, after);
            logCmd(`ALIGN: ${before.length} object(s) aligned (move + rotate).`);
          }
          clearPickState();
          setTool("select");
          draw();
        }
        return true;
      }
      case "matchlayer": {
        if (pick.stage === "edges") {
          if (hit < 0) {
            logCmd(domT("0 found"));
            return true;
          }
          pick.srcLayer = ents[hit].layer;
          pick.stage = "targets";
          logCmd(`Source layer: ${pick.srcLayer}. ${pickPrompt()}`);
          return true;
        }
        if (hit < 0 || ents[hit].layer === pick.srcLayer) return true;
        const e = ents[hit];
        commitReplace([e], [{ ...e, layer: pick.srcLayer }]);
        logCmd(`MATCHLAYER: moved to ${pick.srcLayer}.`);
        return true;
      }
      case "lengthen": {
        const supported = (e: DxfEntity | undefined): boolean => !!e && (e.type === "LINE" || e.type === "ARC" || (e.type === "LWPOLYLINE" && !e.closed && !e.hatch && e.points.length >= 2));
        if (pick.stage === "obj") {
          if (hit < 0 || !supported(ents[hit])) {
            logCmd(hit < 0 ? "0 found" : "LENGTHEN: pick a LINE, ARC or open polyline.");
            return true;
          }
          pick.obj = hit;
          const e = ents[hit];
          // Which end did the user click near? Compare distance to each span end.
          const a = spanEnd(e, true),
            b = spanEnd(e, false);
          pick.nearEnd = a && b && Math.hypot(wp.x - a.x, wp.y - a.y) < Math.hypot(wp.x - b.x, wp.y - b.y) ? "start" : "end";
          if (pick.lenMode === "dyn") {
            pick.stage = "newend";
            logCmd(pickPrompt());
          } else {
            const after = pick.lenMode === "total"
              ? X.lengthenTotal(e, pick.nearEnd, pick.lenVal)
              : X.lengthenTotal(e, pick.nearEnd, Math.max(1e-9, X.entitySpanLength(e) + pick.lenVal));
            if (!after) logCmd("LENGTHEN: cannot apply that length to this object.");
            else {
              commitModify([e], [after]);
              logCmd(`LENGTHEN ${pick.lenMode === "total" ? "total" : "delta"} = ${fmt(pick.lenVal)}: new length = ${fmt(X.entitySpanLength(after))}.`);
            }
            clearPickState();
            setTool("select");
            draw();
          }
          return true;
        }
        // stage "newend": dynamic stretch — the click point projected onto the end tangent.
        const e = ents[pick.obj];
        if (!e || !supported(e)) return true;
        const s2 = snapped(wp);
        const after = X.lengthenTo(e, pick.nearEnd, s2 ? { x: s2.x, y: s2.y } : wp);
        if (!after) return true;
        // A one-shot override is consumed by the snap pick it restricted.
        if (s2) cadSnapOverride.consumeAfterSnap();
        commitModify([e], [after]);
        logCmd(`LENGTHEN: new length = ${fmt(X.entitySpanLength(after))}.`);
        clearPickState();
        setTool("select");
        draw();
        return true;
      }
      case "divide":
      case "measure": {
        if (hit < 0) {
          logCmd(domT("0 found"));
          return true;
        }
        const e = ents[hit];
        if (e.type !== "LINE" && e.type !== "ARC" && !(e.type === "LWPOLYLINE" && !e.closed && !e.hatch && e.points.length >= 2)) {
          logCmd(`${pick.kind === "divide" ? "DIVIDE" : "MEASURE"}: pick a LINE, ARC or open polyline.`);
          return true;
        }
        pick.obj = hit;
        setSel([hit]);
        const ask = pick.kind === "divide" ? "Enter the number of segments:" : "Specify length of segments:";
        logCmd(ask);
        pendingNumeric = (v) => {
          pendingNumeric = null;
          if (!pick || (pick.kind !== "divide" && pick.kind !== "measure")) return;
          const ent = ents[pick.obj];
          if (!ent) return;
          const pts2 = pick.kind === "divide" ? X.divPoints(ent, Math.round(v)) : X.measPoints(ent, v);
          if (!pts2.length) {
            logCmd(pick.kind === "divide" ? `DIVIDE: ${Math.round(v)} segment(s) do not fit.` : "MEASURE: that spacing does not fit on the object.");
          } else {
            const list: DxfEntity[] = pts2.map((q) => ({ type: "POINT", layer: currentLayer, ...newObjectProps(), position: { x: q.x, y: q.y } }));
            addEntities(list);
            logCmd(`${pick.kind === "divide" ? "DIVIDE" : "MEASURE"}: ${list.length} point(s) placed on ${currentLayer}.`);
          }
          clearPickState();
          setTool("select");
          draw();
        };
        return true;
      }
      case "ddedit": {
        if (hit < 0) {
          logCmd(domT("0 found"));
          return true;
        }
        const e = ents[hit];
        // 2D-7: DDEDIT on a table edits the picked cell.
        if (e.type === "TABLE") return editTableCell(hit, wp);
        if (e.type !== "TEXT") {
          logCmd("DDEDIT: pick a TEXT / MTEXT object or a table cell.");
          return true;
        }
        pick.obj = hit;
        setSel([hit]);
        logCmd(`Current text: ${e.value}`);
        logCmd("Enter new text: (empty Enter keeps the existing text, Esc cancels)");
        pendingText = (s) => {
          pendingText = null;
          const ent = ents[pick?.obj ?? -1];
          if (!ent || ent.type !== "TEXT" || !s) {
            logCmd("DDEDIT: text unchanged.");
          } else {
            commitModify([ent], [{ ...ent, value: s }]);
            logCmd("DDEDIT: text updated.");
          }
          clearPickState();
          setTool("select");
          draw();
        };
        return true;
      }
      case "layiso": {
        if (hit < 0) {
          logCmd(domT("0 found"));
          return true;
        }
        const layerName = ents[hit].layer;
        if (!preIsoHidden) preIsoHidden = [...hidden];
        hidden.clear();
        for (const l of doc?.layers ?? []) if (l.name !== layerName) hidden.add(l.name);
        logCmd(`LAYISO: layer "${layerName}" isolated — ${hidden.size} layer(s) hidden. LAYUNISO to restore.`);
        clearPickState();
        setTool("select");
        draw();
        return true;
      }
      case "layoff": {
        if (hit < 0) {
          logCmd(domT("0 found"));
          return true;
        }
        hidden.add(ents[hit].layer);
        logCmd(`LAYOFF: layer "${ents[hit].layer}" is now off.`);
        clearPickState();
        setTool("select");
        draw();
        return true;
      }
      case "laylck":
      case "layunlck": {
        if (hit < 0) {
          logCmd(domT("0 found"));
          return true;
        }
        const layerName = ents[hit].layer;
        const lyr = doc?.layers.find((l) => l.name === layerName);
        if (lyr) {
          lyr.locked = pick.kind === "laylck";
          if (lyr.locked) pruneLockedFromSel();
          logCmd(`${pick.kind === "laylck" ? "LAYLCK" : "LAYUNLCK"}: layer "${layerName}" is now ${lyr.locked ? "locked" : "unlocked"}.`);
        } else logCmd(`Layer "${layerName}" is not in the layer table.`);
        clearPickState();
        setTool("select");
        draw();
        return true;
      }
      case "mleader": {
        const pt = { x: wp.x, y: wp.y };
        if (pick.stage === "obj") {
          pick.p1 = pt;
          pick.stage = "landing";
          logCmd(pickPrompt());
          return true;
        }
        if (pick.stage === "landing") {
          if (!pick.p1) return true;
          pick.landing = pt;
          logCmd("Enter leader text: (type in the command line, empty Enter = cancel)");
          pendingText = (s) => {
            pendingText = null;
            const a = pick?.p1,
              b = pick?.landing;
            if (!a || !b) return;
            if (!s) {
              logCmd("MLEADER: cancelled (no text).");
            } else {
              const span = bounds ? Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) : 0;
              const h = span > 0 ? span / 100 : 2;
              // MLEADER carries the same filled-triangle arrowhead as LEADER
              // (2D-9): arrowhead + line + text, committed as real entities.
              // 2D-30: the arrowhead is baked geometry, so it is sized by the
              // annotation scale at creation (the TEXT keeps its nominal
              // height — the paint path scales TEXT by annoScale).
              const arrowSize = Math.max(h * 2.5, h) * annoScale;
              const arrow = Ann.buildLeaderArrowhead(a, b, arrowSize);
              const parts: DxfEntity[] = [
                { type: "LINE", layer: currentLayer, ...newObjectProps(), start: { x: a.x, y: a.y }, end: { x: b.x, y: b.y } },
                { type: "TEXT", layer: currentLayer, ...newObjectProps(), position: { x: b.x + h * 0.25, y: b.y + h * 0.25 }, height: h, value: s },
              ];
              if (arrow) parts.unshift({ ...arrow, layer: currentLayer, ...newObjectProps() });
              addEntities(parts);
              logCmd(`MLEADER: leader with text "${s}" added.`);
            }
            clearPickState();
            setTool("select");
            draw();
          };
          pick.stage = "obj";
          return true;
        }
        return true;
      }
      case "con2p": {
        // One-shot geometric constraints (Parametric tab). Single-pick fixes
        // apply immediately and stay armed; two-pick relations take a source
        // ("obj") and a destination ("targets") pick. Every application is a
        // real geometry edit through commitModify (undoable).
        const pk = pick;
        const twoPick =
          pk.con === "perpendicular" || pk.con === "parallel" || pk.con === "tangent" ||
          pk.con === "concentric" || pk.con === "coincident" || pk.con === "symmetric" ||
          pk.con === "equal" || pk.con === "dcangular";
        if (pk.stage === "obj") {
          if (hit < 0) {
            logCmd(domT("0 found"));
            return true;
          }
          const src = ents[hit];
          if (!src) return true;
          if (pk.con === "horizontal" || pk.con === "vertical") {
            const after = pk.con === "horizontal" ? P.fixHorizontal(src) : P.fixVertical(src);
            if (!after) {
              logCmd(`${pk.con.toUpperCase()}: pick a LINE.`);
              return true;
            }
            commitModify([src], [after]);
            logCmd(`${pk.con.toUpperCase()} constraint applied.`);
            if (pk.con === "horizontal" || pk.con === "vertical") recordRelation(pk.con, [after]);
            draw();
            return true;
          }
          if (pk.con === "dcradius" || pk.con === "dcdiameter") {
            if (!P.isCircle(src) && !P.isArc(src)) {
              logCmd(`${pk.con.toUpperCase()}: pick a circle or arc.`);
              return true;
            }
            pk.conSrc = hit;
            logCmd(`Current ${pk.con === "dcradius" ? "radius" : "diameter"} = ${fmt(pk.con === "dcradius" ? src.radius : src.radius * 2)}. Enter value:`);
            pendingNumeric = (v) => {
              pendingNumeric = null;
              const e = ents[pk.conSrc];
              if (!e) return;
              const r = pk.con === "dcdiameter" ? v / 2 : v;
              const after = P.dimRadius(e, r);
              if (!after) {
                logCmd("DC: value must be positive.");
                return;
              }
              commitModify([e], [after]);
              logCmd(`${pk.con === "dcdiameter" ? "DCDIAMETER" : "DCRADIUS"}: ${pk.con === "dcdiameter" ? "diameter" : "radius"} set to ${fmt(v)}.`);
              recordRelation("radius", [after], r);
              draw();
            };
            return true;
          }
          if (pk.con === "dclinear") {
            if (!P.isLine(src)) {
              logCmd("DCLINEAR: pick a LINE.");
              return true;
            }
            pk.conSrc = hit;
            logCmd(`Current length = ${fmt(Math.hypot(src.end.x - src.start.x, src.end.y - src.start.y))}. Enter value:`);
            pendingNumeric = (v) => {
              pendingNumeric = null;
              const e = ents[pk.conSrc];
              if (!e) return;
              const after = P.dimLinear(e, v);
              if (!after) {
                logCmd("DCLINEAR: value must be positive.");
                return;
              }
              commitModify([e], [after]);
              logCmd(`DCLINEAR: length set to ${fmt(v)}.`);
              recordRelation("length", [after], v);
              draw();
            };
            return true;
          }
          if (!twoPick) {
            logCmd(`CONSTRAINT: unknown constraint "${pk.con}".`);
            return true;
          }
          // two-pick relations: remember the source, arm the second stage
          pk.conSrc = hit;
          pk.stage = "targets";
          logCmd(pickPrompt());
          return true;
        }
        // stage "targets" — apply the relation between the source and this pick
        if (hit < 0) return true;
        const a = ents[pk.conSrc];
        const b = ents[hit];
        if (!a || !b || a === b) return true;
        if (pk.con === "dcangular") {
          logCmd("Enter angle in degrees:");
          pendingNumeric = (v) => {
            pendingNumeric = null;
            const after = P.dimAngular(a, b, v);
            if (!after) {
              logCmd("DCANGULAR: pick two LINEs.");
              return;
            }
            commitModify([b], [after]);
            logCmd(`DCANGULAR: angle set to ${fmt(v)}°.`);
            draw();
          };
          return true;
        }
        const after =
          pk.con === "parallel" ? P.fixParallel(a, b)
          : pk.con === "perpendicular" ? P.fixPerpendicular(a, b)
          : pk.con === "tangent" ? P.fixTangent(a, b)
          : pk.con === "concentric" ? P.fixConcentric(a, b)
          : pk.con === "coincident" ? P.fixCoincident(a, b)
          : pk.con === "symmetric" ? P.fixSymmetric(a, b)
          : pk.con === "equal" ? P.fixEqual(a, b)
          : null;
        if (!after) {
          logCmd(`${pk.con.toUpperCase()}: those object types cannot be constrained this way.`);
          return true;
        }
        commitModify([b], [after]);
        logCmd(`${pk.con.toUpperCase()} constraint applied to the second object.`);
        if (pk.con === "parallel" || pk.con === "perpendicular" || pk.con === "tangent" || pk.con === "concentric" || pk.con === "equal") recordRelation(pk.con, [a, after]);
        else logCmd(`  · ${pk.con.toUpperCase()} was applied once; it is not tracked by the solver yet.`);
        draw();
        pk.stage = "obj";
        logCmd(pickPrompt());
        return true;
      }
      case "confix": {
        // FIX / UNFIX — pin or release the picked object
        if (hit < 0) {
          logCmd(domT("0 found"));
          return true;
        }
        const src = ents[hit];
        if (!src) return true;
        if (fixedEnts.has(src)) {
          fixedEnts.delete(src);
          logCmd("UNFIX: constraint removed from object.");
        } else {
          fixedEnts.add(src);
          logCmd("FIX: object pinned — edits are refused until UNFIX.");
        }
        draw();
        return true;
      }
      case "txt2mtxt": {
        if (hit < 0) {
          logCmd(domT("0 found"));
          return true;
        }
        const src = ents[hit];
        const after = src ? P.textToMText(src) : null;
        if (!src || !after) {
          logCmd("TXT2MTXT: pick a single-line TEXT object (MTEXT is skipped).");
          return true;
        }
        commitModify([src], [after]);
        logCmd("TXT2MTXT: converted to MTEXT (wrapped column).");
        draw();
        return true;
      }
      case "explodetext": {
        if (hit < 0) {
          logCmd(domT("0 found"));
          return true;
        }
        const src = ents[hit];
        const after = src ? P.mTextToText(src) : null;
        if (!src || !after) {
          logCmd("EXPLODETEXT: pick an MTEXT (wrapped) object.");
          return true;
        }
        commitModify([src], [after]);
        logCmd("EXPLODETEXT: MTEXT exploded back to plain TEXT.");
        draw();
        return true;
      }
      case "textmask": {
        if (hit < 0) {
          logCmd(domT("0 found"));
          return true;
        }
        const src = ents[hit];
        const after = src ? P.textMaskToggle(src) : null;
        if (!src || !after) {
          logCmd("TEXTMASK: pick a TEXT / MTEXT object.");
          return true;
        }
        commitModify([src], [after]);
        logCmd(`TEXTMASK: mask ${after.type === "TEXT" && after.mask ? "ON — background box drawn behind the text" : "OFF"}.`);
        draw();
        return true;
      }
      case "laymrg": {
        if (pick.stage === "obj") {
          if (hit < 0) {
            logCmd(domT("0 found"));
            return true;
          }
          const src = ents[hit];
          if (!src) return true;
          pick.srcLayer = src.layer;
          pick.stage = "targets";
          logCmd(`Source layer: ${src.layer}. ${pickPrompt()}`);
          return true;
        }
        if (hit < 0) return true;
        const dst = ents[hit];
        if (!dst) return true;
        const target = dst.layer;
        const srcLayer = pick.srcLayer;
        if (target.toUpperCase() === srcLayer.toUpperCase()) {
          logCmd("LAYMRG: pick an object on a DIFFERENT layer as the destination.");
          return true;
        }
        const doomed = ents.filter((e) => e.layer.toUpperCase() === srcLayer.toUpperCase());
        if (!doomed.length) {
          logCmd("LAYMRG: source layer has no objects.");
        } else {
          const after = doomed.map((e) => ({ ...e, layer: target }));
          commitReplace(doomed, after);
          if (doc) doc.layers = doc.layers.filter((l) => l.name.toUpperCase() !== srcLayer.toUpperCase());
          logCmd(`LAYMRG: merged layer "${srcLayer}" into "${target}" (${doomed.length} object(s) moved).`);
        }
        clearPickState();
        setTool("select");
        draw();
        return true;
      }
      case "laydel": {
        if (hit < 0) {
          logCmd(domT("0 found"));
          return true;
        }
        const src = ents[hit];
        if (!src) return true;
        // Shared with the manager's delete button (A16): same guards
        // (layer "0" / current layer are refused) and same undo shape.
        deleteLayerByName(src.layer);
        clearPickState();
        setTool("select");
        draw();
        return true;
      }
      case "textfit": {
        if (pick.stage === "obj") {
          if (hit < 0 || ents[hit]?.type !== "TEXT") {
            logCmd("TEXTFIT: pick a TEXT / MTEXT object.");
            return true;
          }
          pick.conSrc = hit;
          pick.stage = "newend";
          logCmd(pickPrompt());
          return true;
        }
        const e = ents[pick.conSrc];
        if (!e || e.type !== "TEXT") return true;
        const after = P.textFit(e, e.position, { x: wp.x, y: wp.y });
        if (!after) return true;
        commitModify([e], [after]);
        logCmd(`TEXTFIT: width factor set to ${fmt(after.type === "TEXT" ? (after.widthFactor ?? 1) : 1)}.`);
        clearPickState();
        setTool("select");
        draw();
        return true;
      }
      case "arctext": {
        if (hit < 0 || !(ents[hit]?.type === "ARC" || ents[hit]?.type === "CIRCLE")) {
          logCmd("ARCTEXT: pick an ARC or CIRCLE for the text to follow.");
          return true;
        }
        const arc = ents[hit];
        logCmd("Enter text to lay along the arc: (type in the command line, empty Enter = cancel)");
        pendingText = (s) => {
          pendingText = null;
          if (!s || !arc) {
            logCmd("ARCTEXT: cancelled.");
            return;
          }
          const span = bounds ? Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) : 0;
          const h = span > 0 ? span / 100 : 2;
          const res = P.arcText(arc, s, h);
          if (!res || !res.entities.length) {
            logCmd("ARCTEXT: could not lay text on that curve.");
            return;
          }
          addEntities(res.entities);
          logCmd(`ARCTEXT: ${res.entities.length} glyph(s) laid along the curve.`);
          clearPickState();
          setTool("select");
          draw();
        };
        return true;
      }
      case "breakline": {
        if (pick.stage === "p1") {
          pick.p1 = { x: wp.x, y: wp.y };
          pick.stage = "p2";
          logCmd(pickPrompt());
          return true;
        }
        if (!pick.p1) return true;
        const ent = P.breakline(pick.p1, { x: wp.x, y: wp.y }, currentLayer);
        addEntities([ent]);
        logCmd("BREAKLINE: break symbol added.");
        pick.p1 = null;
        pick.stage = "p1";
        logCmd(pickPrompt());
        draw();
        return true;
      }
    }
  }

  /** JOIN finisher (Enter / right-click during JOIN). */
  function finishJoin(): void {
    if (!pick || pick.kind !== "join") return;
    const members = pickTargets();
    const merged = X.chainPolyline(members);
    if (!merged) {
      logCmd(`JOIN: ${members.length} object(s) do not form a connected chain (LINE / open LWPOLYLINE only).`);
      clearPickState();
      setTool("select");
      draw();
      return;
    }
    commitReplace(members, [merged]);
    const verts = merged.type === "LWPOLYLINE" ? merged.points.length : 2;
    logCmd(`JOIN: ${members.length} object(s) joined into 1 polyline with ${verts} vertices.`);
    clearPickState();
    setTool("select");
    draw();
  }

  /** EXPLODE: break selection into simpler entities (polylines → lines). */
  function explodeSelection(): void {
    if (!sel.size) {
      logCmd(`Command: EXPLODE — ${domT("0 found")}`);
      return;
    }
    const before = [...sel].map((i) => ents[i]).filter((e): e is DxfEntity => !!e);
    const after: DxfEntity[] = [];
    let hatched = 0, blockRefs = 0;
    for (const e of before) {
      if (e.type === "TABLE") {
        // 2D-7: a table explodes back to its grid lines + one TEXT per
        // non-empty cell — the loose form the tool used to emit.
        for (const part of explodeTable(e)) after.push(part);
      } else if (e.type === "LWPOLYLINE") {
        if (e.hatch) hatched++;
        const n = e.points.length;
        const m = e.closed ? n : n - 1;
        for (let i = 0; i < m; i++) {
          const a = e.points[i],
            b = e.points[(i + 1) % n];
          after.push({ type: "LINE", layer: e.layer, color: e.color, rgb: e.rgb, lineType: e.lineType, lineweight: e.lineweight, ltScale: e.ltScale, transparency: e.transparency, start: { x: a.x, y: a.y }, end: { x: b.x, y: b.y } });
        }
      } else if (e.type === "INSERT") {
        // Native block reference → its one-level children (nested references stay references).
        const kids = explodeInsert(doc?.blocks, e);
        if (!kids.length) { after.push(e); continue; }
        for (const k of kids) after.push(k);
        blockRefs++;
      } else after.push(e);
    }
    if (after.length === before.length && !blockRefs) {
      logCmd("EXPLODE: nothing to explode in the selection — polylines, block references and tables are the composite objects.");
      return;
    }
    commitReplace(before, after);
    logCmd(`EXPLODE: ${before.length} object(s) → ${after.length} entities.${hatched ? ` Hatch fill removed from ${hatched} boundary polyline(s).` : ""}`);
  }

  /** OFFSET click flow. Returns true when the click was consumed. */
  function onOffsetClick(wp: M.Pt): boolean {
    switch (offStage) {
      case "dist": {
        offPick = { x: wp.x, y: wp.y };
        offStage = "dist2";
        logCmd("Specify second point:");
        return true;
      }
      case "dist2": {
        const d = Math.hypot(wp.x - offPick!.x, wp.y - offPick!.y);
        offDist = d;
        offPick = null;
        offStage = "pickObj";
        logCmd(`Offset distance = ${fmt(d)}`);
        logCmd("Select object to offset:");
        return true;
      }
      case "pickObj": {
        if (offDist == null) {
          logCmd("Specify the offset distance first (click two points or type a value).");
          offStage = "dist";
          return true;
        }
        const i = idx ? M.pickEntity(idx, ents, wp.x, wp.y, 10 / view.scale, pickable) : -1;
        if (i < 0) {
          logCmd(domT("0 found"));
          return true;
        }
        offTarget = i;
        setSel([i]);
        offStage = "pickSide";
        logCmd("Specify point on side to offset:");
        return true;
      }
      case "pickSide": {
        const e = ents[offTarget];
        if (!e || offDist == null) {
          offStage = "pickObj";
          offTarget = -1;
          logCmd("Select object to offset:");
          return true;
        }
        const copy = X.offsetEnt(e, offDist, wp);
        if (!copy) {
          logCmd(`Cannot offset that ${e.type} — the offset would collapse the shape.`);
        } else {
          addEntities([copy]);
          logCmd(`Offset created: ${copy.type} at ${fmt(offDist)}`);
        }
        offTarget = -1;
        sel.clear();
        selected = -1;
        showProps();
        offStage = "pickObj";
        logCmd("Select object to offset:");
        return true;
      }
    }
  }

  /** Offset prompt for the dynamic-input HUD / command log. */
  function offsetPrompt(): string {
    switch (offStage) {
      case "dist":
        return `Specify offset distance or <${offDist != null ? fmt(offDist) : "distance"}>: (click two points or type a value)`;
      case "dist2":
        return "Specify second point:";
      case "pickObj":
        return "Select object to offset:";
      case "pickSide":
        return "Specify point on side to offset:";
    }
  }

  /** Central modify/offset pointer-down handler. Returns true when consumed. */
  function onModPointerDown(wp: M.Pt): boolean {
    if (tool === "offset") return onOffsetClick(wp);
    if (!mod) return false;

    if (mod.stage === "select") {
      const i = idx ? M.pickEntity(idx, ents, wp.x, wp.y, 10 / view.scale, pickable) : -1;
      if (i >= 0) setSel([i], true);
      else logCmd(domT("0 found"));
      return true;
    }
    if (mod.stage === "base") {
      mod.base = { x: wp.x, y: wp.y };
      mod.stage = "second";
      if (mod.kind === "scale") mod.ref = cursor ? { x: cursor.x, y: cursor.y } : { x: wp.x + 1, y: wp.y };
      pendingNumeric =
        mod.kind === "scale"
          ? (k) => {
              applyScale(k);
              clearModState();
              setTool("select");
              draw();
            }
          : mod.kind === "rotate"
            ? (a) => {
                applyRotate(a);
                clearModState();
                setTool("select");
                draw();
              }
            : null;
      logCmd(modPrompt());
      return true;
    }
    if (mod.stage === "second" && mod.base) {
      const b = mod.base;
      switch (mod.kind) {
        case "move": {
          applyMove({ x: wp.x - b.x, y: wp.y - b.y });
          clearModState();
          setTool("select");
          draw();
          return true;
        }
        case "copy": {
          // drawing workspace COPY keeps the original base point for every placement.
          // Do not rebase on the previous destination or offsets become cumulative.
          placeCopy({ x: wp.x - b.x, y: wp.y - b.y });
          logCmd("Specify second point or [Exit]:");
          return true;
        }
        case "paste": {
          // Super Copy placement: every click drops one copy anchored on the
          // clipboard base point; the session stays open for repeat placements.
          if (!mod.carried) {
            mod.carried = true;
            applyClipCarryOver();
          }
          const placed = modTargets().map((e) => X.translateEnt(e, wp.x - b.x, wp.y - b.y));
          if (!placed.length) return true;
          addEntities(placed);
          mod.placedCount = (mod.placedCount ?? 0) + placed.length;
          sel.clear();
          for (const e of placed) {
            const i = ents.indexOf(e);
            if (i >= 0 && selAccept(i)) sel.add(i);
          }
          selected = sel.size ? [...sel][sel.size - 1] : -1;
          showProps();
          logCmd(`${mod.placeLabel ?? "PASTECLIP"}: ${placed.length} object(s) placed — click again for another copy, Enter / Esc to finish`);
          return true;
        }
        case "rotate": {
          applyRotate(M.norm360Deg(b, wp));
          clearModState();
          setTool("select");
          draw();
          return true;
        }
        case "mirror": {
          finishMirrorAxis(wp);
          draw();
          return true;
        }
        case "scale": {
          const refD = mod.ref ? Math.max(1e-9, Math.hypot(mod.ref.x - b.x, mod.ref.y - b.y)) : 1;
          applyScale(Math.hypot(wp.x - b.x, wp.y - b.y) / refD);
          clearModState();
          setTool("select");
          draw();
          return true;
        }
      }
    }
    return false;
  }

  /* ── Load Document ── */
  async function load(file: File): Promise<void> {
    status(`${domT("Reading")} ${file.name}…`);
    // OpenCADStudio absorption: paint the DWG's embedded preview instantly so a
    // big drawing opens like native CAD (image first, parse runs underneath).
    previewInfo = await readDwgPreview(file).catch(() => null);
    if (previewInfo) showPreviewPlaceholder(previewInfo);
    // Large DWGs can legitimately take a while: show the elapsed seconds so
    // the editor is visibly alive instead of silently stuck on one line.
    const t0 = Date.now();
    const tick = window.setInterval(
      () => status(`Reading ${file.name}… ${Math.round((Date.now() - t0) / 1000)}s`),
      1000,
    );
    try {
      const r = await readCadFile(file, { nativeBlocks: nativeBlocksOn() });
      doc = r.doc;
      // The drawing's own UCS travels with the file: the readout follows it.
      docUcs = doc.ucs ?? null;
      if (docUcs) ucsCmd();
      if (doc.namedViews?.length) listNamedViews();
      if (doc.entities.some((e) => e.type === "IMAGE")) listImages();
      if (doc.blocks) bindDocumentBlocks(doc);
      name = file.name;
      publishCadDoc();
      // References declared by the file are listed (missing until the user supplies the file with XRELOAD).
      xrefStore.clear(); xrefFiles.clear(); xview = [];
      if (doc.xrefs?.length) {
        const decls = [...doc.xrefs];
        void (async () => {
          xrefStore.hostPath = `/${name}`;
          for (const d of decls) await xrefStore.attach(d.path, { name: d.name, kind: d.kind });
          refreshXrefs();
          const miss = xrefStore.list().filter((r) => r.status === "missing").length;
          if (miss) logCmd(`XREF: ${miss} of ${decls.length} reference(s) not found — run XSTATUS, then XRELOAD <name> to supply the file.`);
        })();
      }
      drawingClock = AcadParity.createClock();
      cadGroups.clear();
      xrefs.length = 0;
      modelEnts = doc.entities;
      // Phase 4c: verify stored constraints against the objects as read (before any straighten rewrites them).
      const restoredCons = verifyConstraints(doc.constraints, modelEnts);
      // The drawing opens exactly as it is stored. It used to be rotated on
      // open — the world geometry rewritten to the principal axis, and the view
      // turned to match — so a sheet drawn at an angle came up turned, with no
      // command having asked for it. Rotation is an explicit command now: PLAN
      // straightens the drawing, and the view commands turn it.
      let b: M.BBox | null = null;
      for (const e of modelEnts) {
        const eb = M.entityBBox(e);
        if (Number.isFinite(eb.minX + eb.maxX + eb.minY + eb.maxY)) b = M.unionBBox(b, eb);
      }
      if (!b && !doc.layouts?.length) throw new Error("The file has no drawable geometry");
      // Fit and the zoom floor use the bounds of everything drawn, not trimmed
      // bounds. robustEntityBounds (kept for the scale bar) drops geometry far
      // from the median centre, and a real drawing can hold two legitimate
      // clusters - a site plan at grid coordinates plus a detail block near the
      // origin - so a fit to the trimmed box leaves the second cluster off
      // screen and out of reach except by blind panning.
      const content = M.contentBounds?.(modelEnts) ?? b;
      modelBounds = content ?? b ?? { minX: 0, minY: 0, maxX: 1, maxY: 1 };
      // The first open uses the drawing's own answer to "where am I": the
      // extents the file declares, which is what the native viewer frames, and
      // which is the corridor on a georeferenced file whose stray geometry sits
      // 610,000 ft away at the origin. bounds stays the whole content so the
      // zoom percentage, the zoom floor and Zoom Extents are relative to
      // everything drawn and the far cluster is one Zoom Extents away.
      //
      // A file with no declared extents (or extents that are not finite) falls
      // back to the trimmed cluster, then to the content.
      const declared = M.usableExtentsBox(doc.extents);
      openFitBounds = declared ?? M.robustEntityBounds?.(modelEnts) ?? modelBounds;
      modelIdx = M.buildIndex(modelEnts, modelBounds);
      layoutIdxCache.clear();
      hidden.clear();
      fixedEnts.clear();
      relations.length = 0;
      for (const c of restoredCons.ok) {
        const objs = c.refs.map((i) => modelEnts[i]);
        if (objs.some((o) => !o)) continue;
        relations.push({ kind: c.kind, ids: objs.map(uidOf), ...(c.value !== undefined ? { value: c.value } : {}) });
      }
      if (relations.length) logCmd(`Restored ${relations.length} constraint(s) saved with this drawing — GCLIST shows them, GCSOLVE re-applies them.`);
      if (restoredCons.dropped) logCmd(`Dropped ${restoredCons.dropped} stored constraint(s): the objects they named no longer match the file.`);
      for (const l of doc.layers) if (l.off || l.frozen) hidden.add(l.name);
      // Restore object-level visibility persisted by QSAVE (DXF group 60 Invisible).
      hiddenEntities.clear();
      for (const e of doc.entities) if (e.invisible) hiddenEntities.add(e);
      markups = [];
      dimStyleList = r.format === "dxf" ? DIM.dimStylesFromDxf(doc) : DIM.defaultDimStyles();
      // A DXF with no DIMSTYLE table silently gets the built-in styles, which
      // reads as "the style I set up did not survive the save". Say which
      // styles are in use, so a correct file never looks like a broken one.
      if (r.format === "dxf" && !Object.keys(doc.dimStyleTable ?? {}).length) {
        logCmd(`This file carries no DIMSTYLE table — using the built-in ${dimStyleList[0].name}.`);
      }
      currentDimStyleName = dimStyleList[0].name;
      dimRecords.clear();
      dimSeq = 0;
      lastLinearRecord = null; // chain roots belong to the loaded drawing
      lastBaselineRecord = null;
      results = [];
      layerFilter = "";
      origin = null;
      typeFilter = new Set();
      offsetEntity = -1;
      $<HTMLInputElement>("lf").value = "";
      emptyEl.style.display = "none";
      cmp = null;

      fillMenus();
      buildTabs();
      // Prefer the densest paper layout when Model is empty-ish or much sparser
      // (door schedules / title sheets often live on layouts; PNG preview matches those).
      let startLayout = modelEnts.length ? -1 : 0;
      if (doc.layouts?.length) {
        let bestI = -1, bestN = modelEnts.length;
        for (let li = 0; li < doc.layouts.length; li++) {
          const n = doc.layouts[li].entities?.length ?? 0;
          if (n > bestN) { bestN = n; bestI = li; }
        }
        if (bestI >= 0 && bestN > modelEnts.length * 1.25) startLayout = bestI;
      }
      activate(startLayout);
      // Restore last view + layer visibility for this file name (same scene, off/frozen layers)
      let restored = restoreDrawingSession(file.name);
      // The file's saved rotation applies whenever we frame the drawing instead
      // of using its stored centre and zoom: the native viewer shows the drawing
      // turned by that angle, so dropping it here leaves the corridor diagonal on
      // a file whose stored view is useless. Same sign as savedViewToView: the
      // drawing turns the other way by the stored angle.
      const fitTwist = ucsActive && doc.savedView?.twist && Math.abs(doc.savedView.twist % 360) > 0.01
        ? doc.savedView.twist
        : 0;
      if (!restored && startLayout < 0) {
        // No session of ours: open on the view saved inside the file (what the native app shows).
        const sv = M.savedViewToView(doc.savedView, modelBounds, view.w, view.h, ucsActive);
        // A saved view can point at empty space: a real file carries a view
        // record from a session spent in an empty corner of the drawing, and
        // opening on it shows a blank canvas with the drawing loaded. The bounds
        // guard in savedViewToView cannot catch it, because the empty corner is
        // inside the content bounds whenever the file also holds geometry near
        // the origin. Ask the view what it shows; if the answer is nothing, the
        // stored centre is not usable and the frame has to move onto the drawing.
        const shown = sv ? M.viewShowsContent(sv, modelEnts) : null;
        const svShowsNothing = !!shown && shown.shown === 0;
        // An empty centre does not make the stored zoom wrong: the native app
        // opens his file at the stored 1,472 ft height, centred on the corridor
        // instead of on the empty corner the record names. Keep that zoom, put
        // the centre on the drawing, and refuse the zoom when the frame it makes
        // would open on a sliver of the drawing or leave it a speck.
        const keptZoom = sv && svShowsNothing
          ? M.recentreSavedView?.(doc.savedView, openFitBounds ?? modelBounds, view.w, view.h, ucsActive) ?? null
          : null;
        const keptBoxes: M.BBox[] = [];
        for (const e of modelEnts) {
          const b = M.entityBBox?.(e);
          if (b) keptBoxes.push(b);
        }
        const keptExtent = keptZoom ? M.viewSpaceExtent?.(keptBoxes, fitTwist, declared, true) ?? null : null;
        const keptCoverage = keptZoom && keptExtent ? M.frameCoverage(keptZoom, keptExtent) : 0;
        if (keptZoom && keptCoverage >= 0.1 && keptCoverage <= 3) {
          uprightRot = 0;
          view = keptZoom;
          draw();
          restored = true;
          logCmd(
            `The view saved in the drawing looks at empty space (${shown!.shown} of ${shown!.total} objects in view) — kept its saved zoom of ${Math.round(doc.savedView!.height)} ft and centred it on the drawing, the way the native app opens it. ZOOM EXTENTS frames the whole drawing.`,
          );
        } else if (sv && svShowsNothing) {
          const what = keptCoverage > 3
            ? "would leave the drawing a speck"
            : `would show only ${(keptCoverage * 100).toFixed(1)}% of the drawing`;
          logCmd(
            `The view saved in the drawing looks at empty space (${shown!.shown} of ${shown!.total} objects in view) and its saved zoom ${what} — fitted the drawing instead.`,
          );
        }
        if (sv && !svShowsNothing) {
          uprightRot = 0;
          view = sv;
          draw();
          restored = true;
          const svTwist = doc.savedView?.twist ?? 0;
          if (svTwist && ucsActive) logCmd(`Opened on the view saved in the drawing (its saved rotation of ${svTwist.toFixed(1)}° applied with the file's own sign, as the native app shows it).`);
          else if (svTwist) logCmd(`Opened on the saved view's centre and zoom; the drawing carries a saved rotation of ${svTwist.toFixed(1)}° that is NOT applied (UCS display is OFF — run UCSVIEW to apply it).`);
          else logCmd("Opened on the view saved in the drawing.");
        }
      }
      if (!restored) {
        // Frame the drawing. No uprighting here — the view is turned only by an
        // explicit command or by the file's own rotation.
        uprightRot = 0;
        const fitTo = openFitBounds ?? bounds;
        // Fit the geometry in the frame the user sees, not the world box: on a
        // rotated view the world box's corners are a diamond and fitting them
        // zooms out to about twice the drawing's real footprint.
        const boxes = M.primitiveBoxes(modelEnts);
        const fitted = boxes.length ? M.fitViewToGeometry?.(boxes, view.w, view.h, 0.06, fitTwist, declared, true) : null;
        if (fitted) view = fitted;
        else if (fitTo) view = M.fitView(fitTo, view.w, view.h, 0.06, fitTwist);
        if (fitTwist) logCmd(`Fitted the drawing, turned by the file's own saved rotation of ${fitTwist.toFixed(1)}°.`);
        draw();
      }
      openedView = { ...view };
      setTool("select");
      showMeas();

      logCmd(`${domT("Loaded:")} ${file.name} (${doc.entities.length} ${domT("entities")}, ${doc.layers.length} ${domT("layers")}, ${unitWord(doc.units)})`);
      // markSaved would overwrite session with current; only mark clean
      dirty = false;
      hooks.onDirty(false);
      scheduleSessionSave();
      hooks.onTitle(name);
      // The rasters this drawing was given last time come back with it. Not
      // awaited: a slow or blocked store leaves the drawing open with its panel
      // saying missing, never a drawing that will not open.
      void hydrateSuppliedImages();
      // 2D-27: a sheets-panel click-through asked for a layout while
      // the drawing's tab was gone and the doc was re-mounted from the
      // registry — switch to it now that the load finished. The name
      // check keeps a stale request from firing on another drawing.
      if (pendingLayout && pendingLayout.name === name) {
        const li = pendingLayout.index;
        pendingLayout = null;
        if (doc.layouts && li >= 0 && li < doc.layouts.length) activate(li);
      }
      status(`${r.summary}`);
      setTimeout(() => status(""), 5000);
    } catch (err) {
      // 2D-27: a failed re-mount drops its pending layout request, so a
      // later manual open of the same file does not switch layouts.
      if (pendingLayout && pendingLayout.name === file.name) pendingLayout = null;
      status(`Could not open ${file.name}: ${(err as Error).message}`);
      setTimeout(() => status(""), 7000);
    } finally {
      clearInterval(tick);
      hidePreviewPlaceholder();
    }
  }

  function activate(i: number): void {
    // A9: a layout switch during BEDIT would swap the session's working
    // copy out from under the editor.
    if (blockEdit) { logCmd("Switch layouts after closing BEDIT (BCLOSE)."); return; }
    if (!doc) return;
    clearModState();
    layoutI = i;
    // A8: a layout switch leaves the active viewport behind.
    activeViewport = null;
    // Remember the last paper layout so MODEL/PAPER can return to it.
    if (i >= 0) lastPaperLayoutI = i;
    sel.clear();
    selected = -1;
    pts = [];
    drawn = [];
    hits = [];
    rband = null;
    // A13: the view history (Zoom Previous) is space-agnostic camera state
    // and must survive a layout switch — it used to be wiped here, so
    // Zoom Previous reported "No previous view" after every switch.
    if (i < 0 || !doc.layouts?.[i]) {
      layoutI = -1;
      ents = modelEnts;
      idx = modelIdx;
      bounds = modelBounds;
    } else {
      const L = doc.layouts[i];
      ents = L.entities;
      bounds = M.layoutBounds(L) ?? modelBounds;
      let ix = layoutIdxCache.get(i);
      if (!ix) {
        ix = M.buildIndex(ents, bounds!);
        layoutIdxCache.set(i, ix);
      }
      idx = ix;
    }
    // A layout opens as drawn: no uprighting on switch. Turning the view is an
    // explicit command.
    uprightRot = 0;
    view = M.fitView(bounds!, view.w, view.h, 0.06, uprightRot);
    tabsEl
      .querySelectorAll<HTMLButtonElement>("button")
      .forEach((b) => b.classList.toggle("on", Number(b.dataset.li) === layoutI));
    buildLayers();
    showProps();
    updateStatus();
    draw();
    scheduleSessionSave();
  }

  /** Create a layout with a default viewport fitted to the model, switch to it. */
  function createLayoutAndActivate(name?: string): void {
    if (blockEdit) { logCmd("LAYOUT: not available inside BEDIT — close the session with BCLOSE first."); return; }
    if (!doc) {
      logCmd("LAYOUT: open a drawing first.");
      return;
    }
    const b = modelBounds;
    const sheet =
      b && Number.isFinite(b.minX + b.maxX + b.minY + b.maxY)
        ? {
            viewCenter: { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, z: 0 },
            viewHeight: Math.max(b.maxY - b.minY, 1) * 1.1,
          }
        : undefined;
    const nm = AcadParity.addLayout(doc, name, sheet);
    buildTabs();
    activate((doc.layouts?.length ?? 1) - 1);
    logCmd(`LAYOUT: created "${nm}".`);
    markDirty();
  }

  /** Delete a layout by name or 1-based number (LAYOUT DELETE). Like
   * AutoCAD, the layout you are standing on cannot be deleted out from
   * under you: confirming the delete of the current layout steps back
   * to Model first, and a layout after the deleted one keeps its
   * identity (its index shifts, so it is re-activated). */
  async function deleteLayoutAndActivate(target: string): Promise<void> {
    if (blockEdit) { logCmd("LAYOUT: not available inside BEDIT — close the session with BCLOSE first."); return; }
    if (!doc) {
      logCmd("LAYOUT: open a drawing first.");
      return;
    }
    const layouts = doc.layouts ?? [];
    const trimmed = target.trim();
    const asNum = Number(trimmed);
    let idx = -1;
    if (trimmed !== "" && Number.isInteger(asNum) && asNum >= 1 && asNum <= layouts.length) {
      idx = asNum - 1;
    } else {
      idx = layouts.findIndex((l) => l.name.toLowerCase() === trimmed.toLowerCase());
    }
    if (idx < 0) {
      logCmd(`LAYOUT: no layout named "${target}".`);
      return;
    }
    const victim = layouts[idx];
    const entCount = victim.entities.length;
    const vpCount = victim.viewports.length;
    if (!(await confirmDialog(
      "Delete layout",
      `Delete layout "${victim.name}"? Its ${entCount} entit${entCount === 1 ? "y" : "ies"} and ${vpCount} viewport${vpCount === 1 ? "" : "s"} will be removed.`,
    ))) {
      logCmd("LAYOUT: delete cancelled.");
      return;
    }
    if (layoutI === idx) activate(-1);
    const deleted = AcadParity.deleteLayout(doc, idx + 1);
    if (!deleted) {
      logCmd(`LAYOUT: could not delete "${victim.name}".`);
      return;
    }
    // The splice shifts every later layout down one index: the cached
    // per-space indices are stale, and so is the remembered paper layout.
    layoutIdxCache.clear();
    lastPaperLayoutI = Math.max(0, Math.min(lastPaperLayoutI, Math.max(0, (doc.layouts?.length ?? 1) - 1)));
    if (layoutI > idx) activate(layoutI - 1);
    buildTabs();
    markDirty();
    logCmd(`LAYOUT: deleted "${deleted}".`);
    cadToast("info", `Layout "${deleted}" deleted.`);
  }

  /** MODEL/PAPER status-bar toggle (A13): PAPER goes to the last paper
   * layout, creating Layout1 when the drawing has none; MODEL returns to
   * model space. The drawing state follows the toggle — activate() swaps
   * the entity list, index and view — it is not a label change. */
  function toggleSpace(): void {
    if (blockEdit) { logCmd("MODEL/PAPER: not available inside BEDIT — close the session with BCLOSE first."); return; }
    if (!doc) return;
    if (layoutI >= 0) {
      activate(-1);
      logCmd("Switched to model space.");
    } else if (doc.layouts?.length) {
      activate(Math.min(lastPaperLayoutI, doc.layouts.length - 1));
      logCmd("Switched to paper space.");
    } else {
      createLayoutAndActivate();
      logCmd("Switched to paper space.");
    }
  }

  function buildTabs(): void {
    // The strip is always visible while a drawing is open (AutoCAD shows
    // the Model tab even with no layouts) so the "+" new-layout button is
    // reachable from a blank drawing, not only once a layout exists.
    if (!doc) {
      tabsEl.style.display = "none";
      tabsEl.innerHTML = "";
      return;
    }
    tabsEl.style.display = "flex";
    tabsEl.innerHTML =
      `<button data-li="-1">Model</button>` +
      (doc.layouts ?? []).map((l, i) => `<button data-li="${i}">${escapeHtml(l.name)}</button>`).join("") +
      `<button data-new-layout title="New layout" aria-label="New layout">+</button>`;
    tabsEl.querySelectorAll<HTMLButtonElement>("button[data-li]").forEach((b) => {
      b.onclick = () => activate(Number(b.dataset.li));
      b.classList.toggle("on", Number(b.dataset.li) === layoutI);
    });
    tabsEl.querySelector<HTMLButtonElement>("button[data-new-layout]")!.onclick = () => createLayoutAndActivate();
  }

  function setSel(ids: number[], add = false): void {
    // Central selection gate (A3): locked-layer entities can never enter the
    // selection, whichever path produced the ids — click, box, Select All,
    // QSELECT, SELECTSIMILAR, LAYSEL, or a pick tool's setSel call.
    const allowed = LayerLock.filterUnlockedIndices(ents, doc?.layers, ids);
    if (!add) sel.clear();
    if (add && allowed.length === 1 && sel.has(allowed[0])) sel.delete(allowed[0]);
    else for (const i of allowed) sel.add(i);
    selected = sel.size ? [...sel][sel.size - 1] : -1;
    // A18: the most recent non-empty selection set is the previous
    // selection (PREVIOUS / P). Clearing the selection never erases it.
    prevSel = Sel18.recordPrevious(prevSel, [...sel]);
    showProps();
    draw();
    if (sel.size) logCmd(`${sel.size} object(s) selected`);
  }

  /** A18: restore the previous selection set (PREVIOUS / P). */
  function restorePreviousSelection(): boolean {
    const live = Sel18.restorePrevious(prevSel, ents.length).filter((i) => ents[i] && visible(ents[i]));
    if (!live.length) {
      logCmd("PREVIOUS: no previous selection to restore.");
      return false;
    }
    setSel(live);
    logCmd(`PREVIOUS: restored ${live.length} object(s) from the previous selection.`);
    return true;
  }

  function zoomToBox(b: M.BBox | null): void {
    if (!b) return;
    pushView();
    const pad = Math.max(b.maxX - b.minX, b.maxY - b.minY, 1e-6) * 0.08;
    view = M.fitView(
      { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad },
      view.w,
      view.h,
      0.02,
    );
    draw();
  }
  function zoomSelection(): void {
    if (idx && sel.size) zoomToBox(M.bboxOfSet(idx, sel));
    else logCmd("Select one or more objects before Zoom to Selected.");
  }

  function saveVisibilityState(): void {
    visibilityHistory.push({ layers: new Set(hidden), entities: new Set(hiddenEntities) });
    if (visibilityHistory.length > 20) visibilityHistory.shift();
  }

  function hideCadSelection(isolate: boolean): void {
    if (!sel.size) { logCmd("Select one or more objects first."); return; }
    saveVisibilityState();
    const keep = new Set([...sel].map((i) => ents[i]).filter(Boolean));
    if (isolate) {
      hidden.clear();
      hiddenEntities.clear();
      for (const entity of ents) if (!keep.has(entity)) hiddenEntities.add(entity);
      logCmd(`Isolated ${keep.size} object(s).`);
    } else {
      for (const entity of keep) hiddenEntities.add(entity);
      logCmd(`Hid ${keep.size} object(s).`);
    }
    sel.clear(); selected = -1;
    showProps(); draw();
  }

  function restoreCadVisibility(): void {
    const previous = visibilityHistory.pop();
    if (previous) {
      hidden.clear(); previous.layers.forEach((x) => hidden.add(x));
      hiddenEntities.clear(); previous.entities.forEach((x) => hiddenEntities.add(x));
    } else {
      hidden.clear(); hiddenEntities.clear();
    }
    buildLayers(); draw();
    logCmd("Visibility restored.");
  }

  function showAllCadObjects(): void {
    visibilityHistory.length = 0;
    hidden.clear(); hiddenEntities.clear();
    buildLayers(); draw();
    logCmd("All objects and layers are visible.");
  }

  function showCadContextMenu(ev: MouseEvent): void {
    ev.preventDefault();
    ev.stopPropagation();
    document.querySelectorAll(".obs-cad-context-menu").forEach((n) => n.remove());
    const menu = document.createElement("div");
    menu.className = "obs-cad-context-menu";
    menu.setAttribute("data-obs-ui", "1");
    menu.style.cssText = "position:fixed;z-index:20000;min-width:245px;max-height:80vh;overflow:auto;padding:5px 0;background:#171d27;color:#f2f6fb;border:1px solid #354254;border-radius:7px;box-shadow:0 12px 32px rgba(0,0,0,.48);font:12px 'Segoe UI',system-ui,sans-serif";
    menu.addEventListener("mousedown", (e) => e.stopPropagation());
    const hasSelection = sel.size > 0;
    const addSep = () => { const d=document.createElement("div"); d.style.cssText="height:1px;background:#303b4b;margin:4px 7px"; menu.appendChild(d); };
    const addLabel = (label: string) => { const d=document.createElement("div"); d.textContent=label; d.style.cssText="padding:5px 11px 3px;color:#aebccd;font-size:9px;font-weight:700;letter-spacing:.08em"; menu.appendChild(d); };
    const addItem = (label: string, run: () => void, disabled = false, danger = false, shortcut = "") => {
      const b=document.createElement("button"); b.type="button"; b.disabled=disabled; b.textContent=label;
      b.style.cssText="display:flex;align-items:center;width:100%;gap:18px;padding:7px 11px;border:0;border-radius:0;background:transparent;text-align:start;color:"+(danger?"#f87171":"inherit")+";font:inherit;cursor:"+(disabled?"default":"pointer")+";opacity:"+(disabled?".55":"1");
      if(shortcut){const k=document.createElement("span");k.textContent=shortcut;k.style.cssText="margin-inline-start:auto;color:#a7b5c6;font-size:10px";b.appendChild(k);}
      b.onmouseenter=()=>{if(!disabled)b.style.background="#263447";}; b.onmouseleave=()=>b.style.background="transparent";
      b.onclick=()=>{menu.remove();run();}; menu.appendChild(b);
    };
    const action=(label:string,toolName:Tool)=>addItem(label,()=>setTool(toolName),!hasSelection);
    if (hasSelection) addLabel(`${sel.size} OBJECT(S) SELECTED`);
    else addLabel("DRAWING COMMANDS");
    addItem("Zoom to Selected",zoomSelection,!hasSelection,false,"ZS");
    addItem("Zoom Extents",zoomExtents,!bounds);
    addItem("Zoom Previous",()=>{const previous=history.pop();if(previous){view={...previous};draw();}else logCmd("No previous view.");},history.length===0);
    addItem("Pan",()=>setTool("pan"));
    addSep();
    addLabel("SELECTION");
    addItem("Select All",()=>setSel(ents.map((e,i)=>visible(e)?i:-1).filter(i=>i>=0)) ,ents.length===0,false,"Ctrl+A");
    addItem("Select Similar (Type + Layer)",()=>{const first=ents[[...sel][0]];if(first)setSel(ents.map((e,i)=>e.type===first.type&&e.layer===first.layer&&visible(e)?i:-1).filter(i=>i>=0));},!hasSelection);
    addItem("Invert Selection",()=>setSel(ents.map((e,i)=>visible(e)&&!sel.has(i)?i:-1).filter(i=>i>=0)),ents.length===0);
    addItem("Deselect All",()=>setSel([]),!hasSelection);
    addItem("Select Previous",()=>restorePreviousSelection(),prevSel.length===0);
    addItem("Quick Select…",()=>openQSelectDialog(),ents.length===0);
    addItem("Selection Filter…",()=>openTypeFilterDialog(),ents.length===0);
    addItem("Fence Select…",()=>setTool("fence"),ents.length===0);
    addItem("Lasso Select…",()=>setTool("lasso"),ents.length===0);
    addSep();
    addLabel("VISIBILITY");
    addItem("Hide Selected",()=>hideCadSelection(false),!hasSelection);
    addItem("Isolate Selected",()=>hideCadSelection(true),!hasSelection);
    addItem("Show All",showAllCadObjects,hidden.size===0&&hiddenEntities.size===0);
    addItem("Restore Previous Visibility",restoreCadVisibility,visibilityHistory.length===0);
    addSep();
    addLabel("CLIPBOARD & TRANSFORM");
    addItem("Copy",()=>setTool("copy"),!hasSelection,false,"CO");
    addItem("Copy to Clipboard",()=>copySelection(),!hasSelection,false,"Ctrl+Shift+C");
    addItem("Paste",()=>setTool("paste"),!clip || !clip.entities.length,false,"Ctrl+V");
    addItem("Paste at Original Coordinates",()=>pasteOrig(),!clip || !clip.entities.length);
    addItem("Move",()=>setTool("move"),!hasSelection,false,"M");
    addItem("Rotate",()=>setTool("rotate"),!hasSelection,false,"RO");
    addItem("Mirror",()=>setTool("mirror"),!hasSelection,false,"MI");
    addItem("Scale",()=>setTool("scale"),!hasSelection,false,"SC");
    addItem("Select Similar",()=>executeDrawingCommand("SELECTSIMILAR"),!hasSelection,false,"SELSIM");
    addItem("Array",()=>executeDrawingCommand("ARRAY"),!hasSelection,false,"AR");
    addItem("Polar Array",()=>executeDrawingCommand("ARRAYPOLAR"),!hasSelection,false,"ARP");
    addItem("Path Array",()=>executeDrawingCommand("ARRAYPATH"),!hasSelection,false,"ARPATH");
    addItem("Offset",()=>setTool("offset"),!hasSelection,false,"O");
    addItem("Bring to Front",()=>executeDrawingCommand("DRAWORDER FRONT"),!hasSelection);
    addItem("Send to Back",()=>executeDrawingCommand("DRAWORDER BACK"),!hasSelection);
    addItem("Match Properties",()=>setTool("match"),!hasSelection,false,"MA");
    addItem("Erase Selected",()=>setTool("erase"),!hasSelection,true,"E");
    addSep();
    addLabel("EDIT GEOMETRY");
    for (const [label,t] of [["Trim","trim"],["Extend","extend"],["Break","break"],["Fillet","fillet"],["Chamfer","chamfer"],["Join","join"],["Explode","explode"],["Stretch","stretch"],["Align","align"],["Lengthen","lengthen"],["Divide","divide"],["Measure","measure"]] as Array<[string,Tool]>) addItem(label,()=>setTool(t),!hasSelection);
    addSep();
    addLabel("LAYERS");
    for (const [label,t] of [["Isolate Object Layer","layiso"],["Turn Off Object Layer","layoff"],["Lock Object Layer","laylck"],["Unlock Object Layer","layunlck"],["Move to Source Layer","matchlayer"]] as Array<[string,Tool]>) addItem(label,()=>setTool(t),!hasSelection);
    addItem("Layer Properties",openLayerPropertiesManager);
    addSep();
    addLabel("DRAWING & SHAPES");
    for (const [label,t] of [["Line","line"],["Polyline","poly"],["Circle","circle"],["Rectangle","rect"],["Arc","arc"],["Polygon","polygon"],["Spline","spline"],["Ellipse","ellipse"],["Donut","donut"],["Point","point"],["XLine","xline"],["Ray","ray"],["Hatch","hatch"],["Wipeout","wipeout"]] as Array<[string,Tool]>) addItem(label,()=>setTool(t));
    addItem("Boundary from Pick…",()=>{ hatchMode = "boundary"; setTool("hatch"); });
    addItem("Hatch & Boundaries Panel…",()=>{ hatchMode = "fill"; void showHatchPalette(); setTool("hatch"); });
    addItem("Edit Hatch…",()=>{ void showHatchPalette(); });
    addSep();
    addLabel("ANNOTATION & DIMENSIONS");
    for (const [label,t] of [["Text","text"],["Multiline Text","mtext"],["Edit Text","ddedit"],["Leader","leader"],["Multileader","mleader"],["Table","table"],["Dimension","dim"],["Linear Dimension","dimlinear"],["Ordinate Dimension","dimord"],["Angular Dimension","dimang"],["Arc Length Dimension","dimarc"],["Diameter Dimension","dimdia"],["Center Mark","dimcenter"],["Continue Dimension","dimcont"],["Baseline Dimension","dimbase"]] as Array<[string,Tool]>) addItem(label,()=>setTool(t));
    addItem("Dimension Style…",()=>openDimStyleManager(),!doc,false,"DIMSTYLE");
    addSep();
    addLabel("DRAWING");
    addItem("Layer Properties",openLayerPropertiesManager);
    addItem("Object Properties",()=>{showProps();});
    addItem("Undo", undo, undoDepth() === 0, false, "Ctrl+Z");
    addItem("Redo", redo, redoDepth() === 0, false, "Ctrl+Y");
    document.body.appendChild(menu);
    const rect=menu.getBoundingClientRect();
    menu.style.left=`${Math.max(6,Math.min(ev.clientX,window.innerWidth-rect.width-6))}px`;
    menu.style.top=`${Math.max(6,Math.min(ev.clientY,window.innerHeight-rect.height-6))}px`;
    const close=(e:PointerEvent)=>{if(!menu.contains(e.target as Node)){menu.remove();document.removeEventListener("pointerdown",close,true);}};
    document.addEventListener("pointerdown",close,true);
    menu.addEventListener("keydown",(e)=>{if(e.key==="Escape"){menu.remove();}});
  }

  /**
   * Right-click Snap Overrides menu (A15): shown while a point-awaiting
   * CAD tool is active, instead of the idle menu. Same visual style as
   * showCadContextMenu; the five override entries arm the one-shot
   * override for the next pick, and "Clear override" disarms it.
   */
  function showCadSnapOverrideMenu(ev: MouseEvent): void {
    ev.preventDefault();
    ev.stopPropagation();
    document.querySelectorAll(".obs-cad-context-menu").forEach((n) => n.remove());
    const menu = document.createElement("div");
    menu.className = "obs-cad-context-menu";
    menu.setAttribute("data-obs-ui", "1");
    menu.style.cssText = "position:fixed;z-index:20000;min-width:245px;max-height:80vh;overflow:auto;padding:5px 0;background:#171d27;color:#f2f6fb;border:1px solid #354254;border-radius:7px;box-shadow:0 12px 32px rgba(0,0,0,.48);font:12px 'Segoe UI',system-ui,sans-serif";
    menu.addEventListener("mousedown", (e) => e.stopPropagation());
    const addSep = () => { const d=document.createElement("div"); d.style.cssText="height:1px;background:#303b4b;margin:4px 7px"; menu.appendChild(d); };
    const addLabel = (label: string) => { const d=document.createElement("div"); d.textContent=label; d.style.cssText="padding:5px 11px 3px;color:#aebccd;font-size:9px;font-weight:700;letter-spacing:.08em"; menu.appendChild(d); };
    const addItem = (label: string, run: () => void, disabled = false, shortcut = "", snapKind = "") => {
      const b=document.createElement("button"); b.type="button"; b.disabled=disabled; b.textContent=label;
      if (snapKind) b.setAttribute("data-snap-override", snapKind);
      b.style.cssText="display:flex;align-items:center;width:100%;gap:18px;padding:7px 11px;border:0;border-radius:0;background:transparent;text-align:start;color:inherit;font:inherit;cursor:"+(disabled?"default":"pointer")+";opacity:"+(disabled?".55":"1");
      if(shortcut){const k=document.createElement("span");k.textContent=shortcut;k.style.cssText="margin-inline-start:auto;color:#a7b5c6;font-size:10px";b.appendChild(k);}
      b.onmouseenter=()=>{if(!disabled)b.style.background="#263447";}; b.onmouseleave=()=>b.style.background="transparent";
      b.onclick=()=>{menu.remove();run();}; menu.appendChild(b);
    };
    addLabel("SNAP OVERRIDES — NEXT PICK ONLY");
    for (const entry of CAD_SNAP_OVERRIDE_ENTRIES) {
      addItem(entry.label, () => armCadSnapOverride(entry.kind), cadSnapOverride.active === entry.kind, entry.keys.toUpperCase(), entry.kind);
    }
    // The rest of AutoCAD's overrides are armed by typing their name while a
    // tool is waiting for a point; the menu lists them with that name.
    for (const [kind, name] of Object.entries(CAD_SNAP_OVERRIDE_NAMES) as [CadSnapOverrideKind, string][]) {
      if (CAD_SNAP_OVERRIDE_ENTRIES.some((e) => e.kind === kind)) continue;
      addItem(cadSnapOverrideLabel(kind), () => armCadSnapOverride(kind), cadSnapOverride.active === kind, name, kind);
    }
    addSep();
    addItem("Clear override", () => clearCadSnapOverride(), !cadSnapOverride.active, "Esc");
    document.body.appendChild(menu);
    const rect=menu.getBoundingClientRect();
    menu.style.left=`${Math.max(6,Math.min(ev.clientX,window.innerWidth-rect.width-6))}px`;
    menu.style.top=`${Math.max(6,Math.min(ev.clientY,window.innerHeight-rect.height-6))}px`;
    const close=(e:PointerEvent)=>{if(!menu.contains(e.target as Node)){menu.remove();document.removeEventListener("pointerdown",close,true);}};
    document.addEventListener("pointerdown",close,true);
    menu.addEventListener("keydown",(e)=>{if(e.key==="Escape"){menu.remove();}});
  }

  function zoomLayer(n: string): void {
    if (!idx) return;
    zoomToBox(M.bboxOfSet(idx, ents.map((e, i) => (e.layer === n ? i : -1)).filter((i) => i >= 0)));
  }

  /* ── Images ── */
  /**
   * The Images panel: every raster the drawing references, whether its file has
   * been supplied, and a control to supply the missing ones. IMAGEATTACH and
   * IMAGEFOLDER were typed commands only, so a drawing that arrived with its
   * images beside it stayed blank unless the user already knew the command name.
   */
  function buildImages(force = false) {
    const list = doc ? drawingImages() : [];
    // The side column is 270 px wide and its height is fixed, so a section that
    // has nothing to say must not take the space the layer list needs: the
    // Images section is hidden unless this drawing actually references rasters
    // (or the user asked for it from the ribbon's Image List button).
    const show = force || list.length > 0;
    imagesEl.style.display = show ? "" : "none";
    imagesHeadEl.style.display = show ? "flex" : "none";
    const named = list.filter((q) => !q.unresolved);
    const supplied = named.filter((q) => q.supplied).length;
    const rows: string[] = [];
    if (!list.length) {
      rows.push(
        `<div style="padding:4px 8px;color:#9aa4b2">${
          doc
            ? "This drawing references no raster images. Attach... supplies one file, Folder... supplies a whole folder."
            : "Open a drawing to see the raster images it references."
        }</div>`,
      );
    } else {
      // A folder of legends is megabytes; one small logo is kilobytes. Say
      // which, rather than rounding a supplied file down to "0 MB".
      const size = (n: number) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
      rows.push(
        `<div style="padding:2px 8px;color:#9aa4b2">${supplied} of ${named.length} supplied${
          list.length > named.length ? ` · ${list.length - named.length} with no resolved path` : ""
        }${suppliedBytes ? ` · ${size(suppliedBytes)} of ${size(MAX_DRAWING_BYTES)} kept` : ""}</div>`,
      );
      for (const q of list) {
        const name = q.unresolved ? "(the drawing names no file for it)" : q.file;
        const badge = q.supplied
          ? `<span style="color:#4ade80">supplied</span>`
          : q.unresolved
            ? `<span style="color:#fbbf24">no path</span>`
            : `<span style="color:#f87171">missing</span>`;
        rows.push(
          `<div class="lyr" style="gap:6px"><span title="${escapeHtml(name)}" style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(name)}</span>${badge}${
            q.supplied
              ? `<button data-if="${escapeHtml(q.file)}" style="padding:0 6px;font-size:10px" title="Forget the supplied file for this reference">Forget</button>`
              : `<button data-ia="1" style="padding:0 6px;font-size:10px" title="Supply the file this reference points at">Attach...</button>`
          }</div>`,
        );
      }
    }
    imagesEl.innerHTML = rows.join("");
    imagesEl.querySelectorAll<HTMLElement>("[data-ia]").forEach((b) => (b.onclick = () => imageAttachCmd()));
    imagesEl.querySelectorAll<HTMLElement>("[data-if]").forEach((b) => (b.onclick = () => forgetSupplied(b.dataset.if ?? "")));
  }

  /* ── Layers ── */
  function buildLayers() {
    // The Images panel reads the same entity list, so it is rebuilt wherever the
    // layer list is: a reference that arrives with a drawing appears without a
    // command, and one that gets supplied loses its "missing" mark.
    buildImages();
    if (!doc) {
      layersEl.innerHTML = "";
      return;
    }
    const counts = M.countByLayer(ents);
    const f = layerFilter.toLowerCase();
    const names = [...new Set([...doc.layers.map((l) => l.name), ...counts.keys()])]
      .filter((n) => !f || n.toLowerCase().includes(f))
      .sort((a, b) => a.localeCompare(b));
    layersEl.innerHTML = names
      .map((n) => {
        const col = rgbToCss(aciToRgb(layerOf(n)?.color ?? 7, 0xffffff));
        return `<label class="lyr"><input type="checkbox" data-l="${escapeHtml(n)}" ${
          hidden.has(n) ? "" : "checked"
        }><span class="sw" style="background:${col}"></span><span data-zl="${escapeHtml(
          n,
        )}" style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap${currentLayer === n ? ";font-weight:700" : ""}" title="${escapeHtml(
          n,
        )} (click to make current · double-click to zoom to layer)">${escapeHtml(n)}</span><span style="color:#778">${
          counts.get(n) ?? 0
        }</span></label>`;
      })
      .join("");
    layersEl
      .querySelectorAll<HTMLElement>("[data-zl]")
      .forEach((el) => {
        // A16: single click makes the layer current. The name sits inside
        // a <label>, so preventDefault stops the click from also toggling
        // the row's visibility checkbox.
        el.onclick = (ev) => {
          ev.preventDefault();
          const n = el.dataset.zl!;
          if (currentLayer === n) return;
          currentLayer = n;
          buildLayers();
          updateStatus();
          scheduleSessionSave();
          logCmd(`LAYER: current layer is now "${n}".`);
        };
        el.ondblclick = (ev) => {
          ev.preventDefault();
          zoomLayer(el.dataset.zl!);
        };
      });
    layersEl
      .querySelectorAll<HTMLInputElement>("input[data-l]")
      .forEach((i) => (i.onchange = () => {
        const ln = i.dataset.l!;
        if (i.checked) {
          hidden.delete(ln);
          const lyr = layerOf(ln);
          if (lyr) { lyr.off = false; }
        } else {
          hidden.add(ln);
          const lyr = layerOf(ln);
          if (lyr && !lyr.frozen) lyr.off = true;
        }
        draw();
        scheduleSessionSave();
      }));
  }

  const allLayers = () => [...new Set([...(doc?.layers.map((l) => l.name) ?? []), ...ents.map((e) => e.layer)])];
  $<HTMLInputElement>("lf").oninput = (e) => {
    layerFilter = (e.target as HTMLInputElement).value;
    buildLayers();
  };
  $("img-attach").onclick = () => imageAttachCmd();
  $("img-folder").onclick = () => imageFolderCmd();
  $("lon").onclick = () => {
    pushLayerVis();
    hidden.clear();
    if (doc) for (const l of doc.layers) { if (!l.frozen) l.off = false; }
    buildLayers();
    draw();
    scheduleSessionSave();
  };
  $("loff").onclick = () => {
    pushLayerVis();
    allLayers().forEach((n) => hidden.add(n));
    if (doc) for (const l of doc.layers) { if (!l.frozen) l.off = true; }
    buildLayers();
    draw();
    scheduleSessionSave();
  };
  $("liso").onclick = () => {
    if (!sel.size) return;
    pushLayerVis();
    const keep = new Set([...sel].map((i) => ents[i].layer));
    allLayers().forEach((n) => (keep.has(n) ? hidden.delete(n) : hidden.add(n)));
    if (doc) {
      for (const l of doc.layers) {
        if (l.frozen) continue;
        l.off = !keep.has(l.name);
      }
    }
    buildLayers();
    draw();
    scheduleSessionSave();
  };

  /** Open Full Layer Properties Manager (LA / LAYER) */
  function openLayerPropertiesManager(): void {
    if (!doc) return;
    const counts = M.countByLayer(ents);
    const names = [...new Set([...doc.layers.map((l) => l.name), ...counts.keys()])].sort((a, b) =>
      a.localeCompare(b),
    );

    const rows = names
      .map((n) => {
        const lyr = layerOf(n);
        const col = rgbToCss(lyr?.rgb != null ? lyr.rgb : aciToRgb(lyr?.color ?? 7, 0xffffff));
        const isOff = hidden.has(n);
        const isFrozen = lyr?.frozen ?? false;
        const isLocked = lyr?.locked ?? false;
        const isCurrent = currentLayer === n;
        const transp = lyr?.transparency ?? 0;
        const plots = lyr?.plot !== false;

        return `
        <tr data-row-l="${escapeHtml(n)}">
          <td style="text-align:center;cursor:pointer" data-act="make-current" title="Click to make current">${isCurrent ? "✔" : ""}</td>
          <td style="font-weight:600;cursor:default" data-act="rename" title="Double-click to rename">${escapeHtml(n)}</td>
          <td style="text-align:center;cursor:pointer" data-act="toggle-on">${isOff ? "💡❌" : "💡"}</td>
          <td style="text-align:center;cursor:pointer" data-act="toggle-freeze">${isFrozen ? "❄️" : "☀️"}</td>
          <td style="text-align:center;cursor:pointer" data-act="toggle-lock">${isLocked ? "🔒" : "🔓"}</td>
          <td style="cursor:pointer" data-act="edit-color" title="Click to change colour${lyr?.rgb != null ? ` (true colour #${lyr.rgb.toString(16).padStart(6, "0").toUpperCase()})` : ""}"><span class="sw" style="display:inline-block;background:${col};vertical-align:middle;margin-inline-end:4px"></span>${lyr?.color ?? 7}${lyr?.rgb != null ? " ᵀ" : ""}</td>
          <td style="cursor:pointer" data-act="edit-lt" title="Click to change linetype">${escapeHtml(lyr?.lineType ?? "Continuous")}</td>
          <td style="cursor:pointer" data-act="edit-lw" title="Click to change lineweight">${lyr?.lineweight != null ? escapeHtml(lineweightLabel(lyr.lineweight)) : "Default"}</td>
          <td style="text-align:center;cursor:pointer" data-act="edit-transparency" title="Click to change transparency (0-90%)">${transp ? `${transp}%` : "—"}</td>
          <td style="text-align:center;cursor:pointer" data-act="toggle-plot" title="Click to toggle plotting">${plots ? "🖨️" : "🚫"}</td>
          <td style="text-align:center"><button data-act="delete" title="Delete layer and its objects" style="background:none;border:none;cursor:pointer;font-size:13px;padding:0 4px">🗑</button></td>
        </tr>`;
      })
      .join("");

    const el = openOverlay(`
      <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #334155;padding-bottom:10px;margin-bottom:12px">
        <b style="font-size:15px;color:#38bdf8">drawing workspace Layer Properties Manager</b>
        <div style="display:flex;gap:6px">
          <button data-r="lyr-new" style="background:#0284c7;color:white;border:none;padding:4px 10px;border-radius:4px;cursor:pointer">＋ New Layer</button>
          <button data-r="lyr-close" style="padding:4px 10px">Close</button>
        </div>
      </div>
      <div style="max-height:60vh;overflow-y:auto">
        <table style="width:100%;font-size:12px;border-collapse:collapse">
          <thead>
            <tr style="color:#9aa4b2;text-align:start;border-bottom:1px solid #334155">
              <th>Status</th><th>Name</th><th>On</th><th>Freeze</th><th>Lock</th><th>Color</th><th>Linetype</th><th>Lineweight</th><th>Transp.</th><th>Plot</th><th>Delete</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `);

    el.querySelector("[data-r=lyr-close]")?.addEventListener("click", () => closeOverlay());
    el.querySelector("[data-r=lyr-new]")?.addEventListener("click", () => {
      void promptLine("New layer", "Enter new layer name", `Layer${names.length + 1}`).then((raw) => {
        const newName = raw?.trim();
        if (newName) {
          if (!doc!.layers.some((l) => l.name === newName)) {
            doc!.layers.push({ name: newName, color: 7, lineType: "Continuous" });
            currentLayer = newName;
            closeOverlay();
            buildLayers();
            openLayerPropertiesManager();
            logCmd(`Layer created: ${newName}`);
          }
        }
      });
    });

    el.querySelectorAll("tr[data-row-l]").forEach((tr) => {
      const lname = tr.getAttribute("data-row-l")!;
      const editField = (act: string, field: "color" | "lineType" | "lineweight") =>
        tr.querySelector(`[data-act=${act}]`)?.addEventListener("click", () => {
          void editLayerProperty(styleApi, lname, field).then((changed) => {
            if (!changed) return;
            closeOverlay();
            buildLayers();
            openLayerPropertiesManager();
            markDirty();
            draw();
          });
        });
      editField("edit-color", "color");
      editField("edit-lt", "lineType");
      editField("edit-lw", "lineweight");
      tr.querySelector("[data-act=toggle-on]")?.addEventListener("click", () => {
        if (hidden.has(lname)) {
          hidden.delete(lname);
          const lyr = layerOf(lname);
          if (lyr) lyr.off = false;
        } else {
          hidden.add(lname);
          const lyr = layerOf(lname);
          if (lyr && !lyr.frozen) lyr.off = true;
        }
        closeOverlay();
        buildLayers();
        openLayerPropertiesManager();
        draw();
        scheduleSessionSave();
      });
      tr.querySelector("[data-act=toggle-freeze]")?.addEventListener("click", () => {
        const lyr = layerOf(lname);
        if (lyr) {
          lyr.frozen = !lyr.frozen;
          if (lyr.frozen) hidden.add(lname);
          else if (!lyr.off) hidden.delete(lname);
        }
        closeOverlay();
        buildLayers();
        openLayerPropertiesManager();
        draw();
        scheduleSessionSave();
      });
      tr.querySelector("[data-act=toggle-lock]")?.addEventListener("click", () => {
        const lyr = layerOf(lname);
        if (lyr) {
          lyr.locked = !lyr.locked;
          if (lyr.locked) pruneLockedFromSel();
        }
        closeOverlay();
        buildLayers();
        openLayerPropertiesManager();
        draw();
        scheduleSessionSave();
      });
      // A16: click the Status cell to make the layer current.
      tr.querySelector("[data-act=make-current]")?.addEventListener("click", () => {
        if (currentLayer === lname) return;
        currentLayer = lname;
        closeOverlay();
        buildLayers();
        openLayerPropertiesManager();
        draw();
        scheduleSessionSave();
        logCmd(`LAYER: current layer is now "${lname}".`);
      });
      // A16: double-click the Name cell to rename (layer "0" is refused,
      // like AutoCAD; duplicates and forbidden characters are refused).
      tr.querySelector("[data-act=rename]")?.addEventListener("dblclick", () => {
        void renameLayerByName(lname).then((ok) => {
          if (!ok) return;
          closeOverlay();
          buildLayers();
          openLayerPropertiesManager();
          draw();
        });
      });
      // A16: click the Plot cell to toggle plotting for the layer.
      // doPlot honours the flag (non-plotting layers are skipped while
      // plotting); the DXF writer already persists it as group 290.
      tr.querySelector("[data-act=toggle-plot]")?.addEventListener("click", () => {
        const lyr = layerOf(lname);
        if (!lyr) return;
        LayerMgr.setLayerPlot(doc!, lname, !LayerMgr.layerPlots(lyr));
        closeOverlay();
        buildLayers();
        openLayerPropertiesManager();
        markDirty();
        draw();
        scheduleSessionSave();
        logCmd(`LAYER: "${lname}" ${LayerMgr.layerPlots(layerOf(lname)) ? "will plot" : "will not plot"}.`);
      });
      // A16: click the Transparency cell to edit it (0-90%, 0 = opaque).
      tr.querySelector("[data-act=edit-transparency]")?.addEventListener("click", () => {
        void editLayerProperty(styleApi, lname, "transparency").then((changed) => {
          if (!changed) return;
          closeOverlay();
          buildLayers();
          openLayerPropertiesManager();
          markDirty();
          draw();
        });
      });
      // A16: delete the layer (and its objects) from the manager.
      // The guards (layer "0", current layer) are checked BEFORE the
      // confirmation prompt, so a refused delete never asks first.
      // Same undo shape as LAYDEL.
      tr.querySelector("[data-act=delete]")?.addEventListener("click", () => {
        const guard = LayerMgr.deleteGuard(doc!, lname, currentLayer);
        if (guard) {
          logCmd(`LAYER: cannot delete — ${guard}`);
          status(`Cannot delete layer: ${guard}`);
          return;
        }
        const count = (doc?.entities ?? []).filter((e) => e.layer.toUpperCase() === lname.toUpperCase()).length +
          (doc?.layouts ?? []).reduce((n, l) => n + l.entities.filter((e) => e.layer.toUpperCase() === lname.toUpperCase()).length, 0);
        const go = async (): Promise<void> => {
          if (count > 0) {
            const yes = await confirmDialog(
              `Delete layer "${lname}"?`,
              `Layer "${lname}" holds ${count} object(s). Delete the layer and its objects?`,
            );
            if (!yes) return;
          }
          if (!deleteLayerByName(lname)) return;
          closeOverlay();
          buildLayers();
          openLayerPropertiesManager();
          draw();
        };
        void go();
      });
    });
  }

  /* ── Properties & Measurements ── */
  function showProps() {
    // 2D-32: every selection change reaches this function (setSel, erase,
    // undo/redo, commitModify/commitReplace, place-copy, isolate, staged
    // pick steps), so the status-bar count refreshes here, not only on
    // the next full updateStatus() rebuild.
    refreshSelCount();
    if (sel.size > 1) {
      let len = 0,
        area = 0;
      const types = new Map<string, number>(),
        lay = new Set<string>();
      for (const i of sel) {
        const e = ents[i],
          m = M.entityMetrics(e);
        len += m.length ?? 0;
        area += m.area ?? 0;
        types.set(e.type, (types.get(e.type) ?? 0) + 1);
        lay.add(e.layer);
      }
      propsEl.innerHTML = `<table>${row("Selected", `${sel.size} objects`)}${[...types]
        .map(([k, n]) => row(k, String(n)))
        .join("")}${row("Layers", String(lay.size))}${row("Total length", fmt(len))}${
        area ? row("Total area", fmt(area, 2)) : ""
      }</table>`;
      const hostMulti = document.createElement("div");
      propsEl.append(hostMulti);
      renderAppearanceEditor(hostMulti, styleApi);
      return;
    }
    const e = ents[selected];
    if (!e) {
      propsEl.innerHTML = doc
        ? `<table>${row("File", name)}${row("Units", unitWord(doc.units))}${row(
            "Objects",
            String(ents.length),
          )}${row("Layers", String(doc.layers.length))}${[...M.countByType(ents)]
            .map(([k, n]) => row(k, String(n)))
            .join("")}</table>`
        : "";
      return;
    }
    const m = M.entityMetrics(e),
      rows: string[] = [
        row("Type", e.type),
        // A16: the Layer row is a control, not read-only text — picking
        // another layer moves the object there (undoable, via commitModify).
        `<tr><td>Layer</td><td><select data-props-layer title="Move object to layer" style="max-width:180px">${allLayers()
          .map((n) => `<option value="${escapeHtml(n)}"${n === e.layer ? " selected" : ""}>${escapeHtml(n)}</option>`)
          .join("")}</select></td></tr>`,
        row(
          "Colour",
          e.rgb != null
            ? `${rgbToCss(e.rgb)}  (#${e.rgb.toString(16).padStart(6, "0").toUpperCase()}, true colour)`
            : e.color
              ? `ACI ${e.color}`
              : "ByLayer",
        ),
      ];
    rows.push(row("Linetype", e.lineType ?? layerOf(e.layer)?.lineType ?? "ByLayer"));
    if (e.ltScale != null && e.ltScale !== 1) rows.push(row("Linetype scale", String(+e.ltScale.toFixed(4))));
    if (e.transparency) rows.push(row("Transparency", `${e.transparency}%`));
    if (e.type === "LWPOLYLINE" && e.hatch)
      rows.push(
        row("Hatch", e.hatch.solid ? "Solid" : e.hatch.pattern ?? "Pattern"),
        row("Loops", String(e.hatch.loops.length)),
        ...(e.hatch.solid
          ? []
          : [
              row("Angle", (e.hatch.angle ?? 0).toFixed(2) + "°"),
              row("Pattern scale", String(+(e.hatch.scale ?? 1).toFixed(4))),
            ]),
      );
    if (e.type === "LINE") rows.push(row("Start", pt(e.start)), row("End", pt(e.end)));
    if (e.type === "CIRCLE" || e.type === "ARC") rows.push(row("Center", pt(e.center)));
    if (e.type === "ARC")
      rows.push(
        row("Start angle", e.startAngle.toFixed(2) + "°"),
        row("End angle", e.endAngle.toFixed(2) + "°"),
        row("Sweep", m.sweep!.toFixed(2) + "°"),
      );
    if (e.type === "LWPOLYLINE" && !e.hatch) {
      rows.push(row("Vertices", String(e.points.length)), row("Closed", e.closed ? "Yes" : "No"));
      // A7: the Width row is a control, not read-only text — typing a
      // number sets the constant width of the whole polyline (undoable,
      // via commitModify). A polyline with varying per-vertex widths
      // shows "varies" until a constant width is set.
      const segCount = e.closed ? e.points.length : e.points.length - 1;
      const allW: number[] = [];
      for (let i = 0; i < segCount; i++) {
        const w = Poly.segmentWidths(e, i);
        allW.push(w.start, w.end);
      }
      const uniform = allW.length > 0 && allW.every((x) => x === allW[0]);
      rows.push(
        `<tr><td>Width</td><td><input type="number" data-props-width min="0" step="any" style="width:90px" value="${uniform ? allW[0] : ""}" placeholder="${uniform ? "" : "varies"}" title="Constant width for the whole polyline (0 = hairline)"></td></tr>`,
      );
    }
    if (e.type === "TEXT") {
      const styleName = e.style ?? "Standard";
      const fileStyle = doc?.textStyles?.[styleName.toUpperCase()];
      const fontName = e.font ?? fileStyle?.font;
      rows.push(
        row("Text", e.value),
        row("Text style", styleName),
        row("Font", fontName ? String(fontName) : "—"),
        row("Height", fmt(e.height)),
        row("Rotation", (e.rotation ?? 0).toFixed(2) + "°"),
        row("Position", pt(e.position)),
      );
    }
    if (e.type === "POINT") rows.push(row("Position", pt(e.position)));
    if (m.radius != null) rows.push(row("Radius", fmt(m.radius)), row("Diameter", fmt(m.diameter!)));
    if (m.length != null) rows.push(row("Length", fmt(m.length)));
    if (m.angle != null) rows.push(row("Angle", m.angle.toFixed(2) + "°"));
    if (m.area != null) rows.push(row("Area", fmt(m.area, 2)));
    // Lineweight is editable here, not just reported: AutoCAD's palette sets a
    // per-object weight from the same list the LWEIGHT dialog shows. ByLayer
    // keeps the object inheriting, which is what it did before.
    rows.push(
      `<tr><td>Lineweight</td><td><select data-props-lw style="max-width:150px">` +
        `<option value=""${e.lineweight == null ? " selected" : ""}>ByLayer</option>` +
        LINEWEIGHTS_MM.map((w) => `<option value="${w}"${e.lineweight === w ? " selected" : ""}>${lineweightLabel(w)}</option>`).join("") +
        `</select>` +
        `<span style="margin-inline-start:6px;color:#9aa4b2">${escapeHtml(e.lineweight == null ? `from layer (${lineweightLabel(layerOf(e.layer)?.lineweight)})` : "object")}</span>` +
        `</td></tr>`,
    );
    propsEl.innerHTML = `<table>${rows.join("")}</table>`;
    // A16: layer change for the single selected object (undoable).
    propsEl.querySelector<HTMLSelectElement>("[data-props-layer]")?.addEventListener("change", (ev) => {
      const v = (ev.target as HTMLSelectElement).value;
      const cur = ents[selected];
      if (!cur || !v || v === cur.layer) return;
      commitModify([cur], [{ ...cur, layer: v }]);
      showProps();
      draw();
    });
    // Per-object lineweight for the single selected object (undoable).
    propsEl.querySelector<HTMLSelectElement>("[data-props-lw]")?.addEventListener("change", (ev) => {
      const v = (ev.target as HTMLSelectElement).value;
      const cur = ents[selected];
      if (!cur) return;
      if (v === "") {
        if (cur.lineweight == null) { showProps(); return; }
        const next = { ...cur } as DxfEntity;
        delete (next as { lineweight?: number }).lineweight;
        commitModify([cur], [next]);
      } else {
        const mm = Number(v);
        if (!Number.isFinite(mm) || cur.lineweight === mm) { showProps(); return; }
        commitModify([cur], [{ ...cur, lineweight: mm } as DxfEntity]);
      }
      showProps();
      draw();
    });
    // A7: width change for the single selected polyline (undoable).
    propsEl.querySelector<HTMLInputElement>("[data-props-width]")?.addEventListener("change", (ev) => {
      const v = Number((ev.target as HTMLInputElement).value);
      const cur = ents[selected];
      if (!cur || cur.type !== "LWPOLYLINE" || !Number.isFinite(v) || v < 0) {
        showProps();
        return;
      }
      commitModify([cur], [Poly.withConstantWidth(cur, v)]);
      showProps();
      draw();
    });
    // A9: dynamic-block parameter controls for a single selected INSERT (undoable, via commitModify).
    if (e.type === "INSERT") {
      const set = dynParamStore.get(e.name);
      if (set && set.params.length) {
        const values = resolvedDynValues(set, e.dynValues);
        const prow: string[] = [];
        for (const p of set.params) {
          const cur = values[p.id];
          if (p.kind === "linear" || p.kind === "rotation") {
            prow.push(
              `<tr><td>${escapeHtml(p.name)}</td><td><input type="number" data-dyn-param="${escapeHtml(p.id)}" step="any" style="width:90px" value="${typeof cur === "number" ? cur : ""}"></td></tr>`,
            );
          } else if (p.kind === "flip") {
            prow.push(
              `<tr><td>${escapeHtml(p.name)}</td><td><input type="checkbox" data-dyn-param="${escapeHtml(p.id)}"${cur === true ? " checked" : ""}></td></tr>`,
            );
          } else if (p.kind === "visibility" || p.kind === "lookup") {
            const options = p.kind === "visibility" ? p.states.map((s) => s.name) : p.table.map((r) => r.value);
            prow.push(
              `<tr><td>${escapeHtml(p.name)}</td><td><select data-dyn-param="${escapeHtml(p.id)}" style="max-width:180px">${options
                .map((o) => `<option value="${escapeHtml(o)}"${String(cur) === o ? " selected" : ""}>${escapeHtml(o)}</option>`)
                .join("")}</select></td></tr>`,
            );
          }
        }
        if (prow.length) {
          const host = document.createElement("div");
          host.innerHTML = `<div style="margin-top:6px;font-weight:600">Dynamic parameters</div><table>${prow.join("")}</table>`;
          propsEl.append(host);
          host.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-dyn-param]").forEach((ctl) => {
            ctl.addEventListener("change", () => {
              const cur = ents[selected];
              if (!cur || cur.type !== "INSERT") return;
              const s = dynParamStore.get(cur.name);
              if (!s) return;
              const param = s.params.find((x) => x.id === ctl.dataset.dynParam);
              if (!param) return;
              let next: Dyn9.DynValue;
              if (param.kind === "linear" || param.kind === "rotation") {
                const v = Number((ctl as HTMLInputElement).value);
                if (!Number.isFinite(v)) {
                  showProps();
                  return;
                }
                next = v;
              } else if (param.kind === "flip") {
                next = (ctl as HTMLInputElement).checked;
              } else {
                next = (ctl as HTMLSelectElement).value;
              }
              commitModify([cur], [{ ...cur, dynValues: { ...(cur.dynValues ?? {}), [param.id]: next } }]);
              logCmd(`Dynamic block "${cur.name}": ${param.name} = ${String(next)}.`);
              showProps();
              draw();
            });
          });
        }
      }
    }
    const hostOne = document.createElement("div");
    propsEl.append(hostOne);
    renderAppearanceEditor(hostOne, styleApi);
  }

  const row = (k: string, v: string) =>
    `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`;
  const pt = (p: { x: number; y: number }) =>
    `${M.convertLength(p.x, doc?.units, du).toFixed(3)}, ${M.convertLength(p.y, doc?.units, du).toFixed(
      3,
    )}`;

  /** A drawing with no declared unit is the one case where the unit is a word. */
  const unitWord = (u?: string): string => (u && u !== "unitless" ? u : domT("unitless"));

  function showMeas() {
    measEl.innerHTML = results.length
      ? results.map((r) => `<div>${escapeHtml(r)}</div>`).join("") +
        `<div style="display:flex;gap:4px;margin-top:6px"><button data-r="mclr">Clear</button><button data-r="mcopy">Copy</button><button data-r="mcsv">CSV</button></div>`
      : `<span style="color:#778">${domT("Drawing controls ready. Wheel zooms, drag pans, click selects. Type commands or pick tools.")}</span>`;
    const b = measEl.querySelector<HTMLButtonElement>("[data-r=mclr]");
    if (b)
      b.onclick = () => {
        results = [];
        drawn = [];
        showMeas();
        draw();
      };
    const cp = measEl.querySelector<HTMLButtonElement>("[data-r=mcopy]");
    if (cp)
      cp.onclick = () => {
        void navigator.clipboard
          ?.writeText(results.join("\n"))
          .then(() => {
            status("Measurements copied");
            setTimeout(() => status(""), 1800);
          })
          .catch(() => status("Copy not allowed"));
      };
    const cs = measEl.querySelector<HTMLButtonElement>("[data-r=mcsv]");
    if (cs)
      cs.onclick = () =>
        download(new Blob([M.resultsToCsv(results)], { type: "text/csv" }), `${base()}-measurements.csv`);
  }

  /* ── Tools Definition ── */
  const T: Array<[Tool, string, string]> = [
    ["pan", "Pan", "P"],
    ["select", "Select", "S"],
    ["line", "Line", "L"],
    ["poly", "Pline", "PL"],
    ["circle", "Circle", "C"],
    ["rect", "Rectang", "REC"],
    ["mview", "MVIEW", "MV"],
    ["arc", "Arc", "A"],
    ["dist", "Distance", "D"],
    ["area", "Area", "AA"],
    ["dim", "Dimension", "Q"],
    ["dimlinear", "Linear Dimension", "DLI"],
    ["erase", "Erase", "E"],
    ["box", "Box", "B"],
    ["fence", "Fence", "FE"],
    ["lasso", "Lasso", "LSO"],
    ["zoomwin", "Zoom Window", "W"],
    ["coord", "Coordinates", "ID"],
    ["radius", "Radius", "R"],
    ["leader", "Leader", "Y"],
    ["cloud", "RevCloud", "U"],
    ["move", "Move", "M"],
    ["copy", "Copy", "CO"],
    ["rotate", "Rotate", "RO"],
    ["mirror", "Mirror", "MI"],
    ["scale", "Scale", "SC"],
    ["offset", "Offset", "O"],
    ["redline", "Redline", "M"],
    ["note", "Text Note", "N"],
    ["text", "Text", "T"],
    ["match", "Match Properties", "MA"],
    ["calibrate", "Calibrate", "K"],
    ["lengthen", "Lengthen", "LEN"],
    ["divide", "Divide", "DIV"],
    ["measure", "Measure", "ME"],
    ["mleader", "MLeader", "MLD"],
    ["txt2mtxt", "TXT2MTXT", "TXT2MTXT"],
    ["explodetext", "ExplodeText", "EXPLODETEXT"],
    ["textfit", "TextFit", "TEXTFIT"],
    ["arctext", "ArcText", "ARCTEXT"],
    ["textmask", "TextMask", "TEXTMASK"],
    ["breakline", "Break-line", "BREAKLINE"],
    ["laymrg", "Layer Merge", "LAYMRG"],
    ["laydel", "Layer Delete", "LAYDEL"],
  ];

  /* Ribbon-style button / group builders (shared by buildBar + buildBar2) */
  function rb(icon: IconName, label: string, attrs: string, title: string, cls = ""): string {
    return (
      `<button class="cadrb${cls ? " " + cls : ""}" ${attrs} title="${escapeHtml(title)}" aria-label="${escapeHtml(label)}">` +
      `<span class="cadrb__icon">${svgIcon(icon)}</span><span class="cadrb__label">${escapeHtml(label)}</span></button>`
    );
  }
  function rg(label: string, body: string, bodyCls = "", groupCls = "", cadTab = "home"): string {
    return (
      `<div class="cadrg${groupCls ? " " + groupCls : ""}" data-cadtab="${cadTab}"><div class="cadrg__body${bodyCls ? " " + bodyCls : ""}">${body}</div>` +
      `<div class="cadrg__label">${escapeHtml(label)}</div></div>`
    );
  }
  /* Ribbon actions (buildBar) and right-side actions (buildBar2), both reachable
     from the shell-level A-menu / Quick Access toolbar via exec(). */
  const act: Record<string, () => void> = {};
  const act2: Record<string, () => void> = {};

  function buildBar() {
    const tip = (k: Tool): string => {
      const d = T.find((x) => x[0] === k);
      return d ? `${d[1]} (${d[2]})` : String(k);
    };
    const tb = (k: Tool, icon: IconName, label: string): string => rb(icon, label, `data-t="${k}"`, tip(k));
    const bgOpts = Object.keys(BG)
      .map((k) => `<option value="${k}" ${k === "drafting" ? "selected" : ""}>${k}</option>`)
      .join("");
    const unitOpts = ["drawing", "mm", "cm", "m", "in", "ft", "ft-in"].map((u) => `<option>${u}</option>`).join("");
    const polarAngleOpts = [5, 10, 15, 22.5, 30, 45, 90]
      .map((angle) => `<option value="${angle}" ${angle === polarAngle ? "selected" : ""}>${angle}°</option>`)
      .join("");

    tools.innerHTML =
      rg(
        "Clipboard",
        rb("copy", "Copy", `data-a="clipcopy"`, "Copy selection to the cross-drawing clipboard (Ctrl+C / Ctrl+Shift+C / COPYCLIP)") +
          rb("cut", "Cut", `data-a="clipcut"`, "Cut selection to the clipboard (Ctrl+X)") +
          rb("paste", "Paste", `data-a="clippaste"`, "Paste clipboard at the cursor — click to place, click again for another copy (Ctrl+V / Ctrl+Shift+V / PASTECLIP)") +
          rb("ref-plane", "Paste to Origin", `data-a="pasteorig"`, "Paste clipboard at original coordinates (Ctrl+Alt+V / PASTEORIG)"),
        "",
        "",
        "home",
      ) +
      rg(
        "AI Copilot",
        rb("generative", "AI Copilot", `data-a="aicopilot"`, "Open the AI copilot docked in this drawing — ask questions, inspect the drawing, or run commands with approval") +
          rb("find", "AI: Drawing Info", `data-a="aicopilot-info"`, "Ask the AI copilot about this drawing (opens the copilot and pre-fills a drawing question)") +
          rb("generative", "Agent Bridge", `data-a="agent-bridge"`, "Open the AI Agent Bridge — window API, postMessage, deep links and the local relay that let external AI clients (AlphaCLI / AlphaCode) run orders directly in this engine"),
        "",
        "",
        "tools",
      ) +
      rg(
        "Select",
        tb("select", "select-all", "Select") +
          tb("box", "isolate", "Box") +
          tb("erase", "delete", "Erase") +
          rb("clear", "Erase Sel", `data-a="erase"`, "Erase selected (DEL / E)") +
          rb("select-all", "Similar", `data-a="selsim"`, "Select objects matching the selected set by type, layer, colour, linetype or lineweight (SELECTSIMILAR)") +
          rb("select-all", "Cycle", `data-a="selection-cycle"`, "Choose between overlapping entities (SELECTIONCYCLING / Ctrl+W)", "on") +
          tb("fence", "select-all", "Fence") +
          tb("lasso", "select-all", "Lasso"),
        "",
        "",
        "home",
      ) +
      rg(
        "Draw",
        tb("line", "mline", "Line") +
          tb("poly", "model-curve", "Pline") +
          tb("polygon", "polygon", "Polygon") +
          tb("rect", "plate", "Rectang") +
          tb("arc", "arc-length", "Arc") +
          tb("circle", "circle", "Circle") +
          tb("spline", "spline", "Spline") +
          tb("ellipse", "ellipse", "Ellipse") +
          tb("donut", "donut", "Donut") +
          tb("point", "point", "Point"),
        "",
        "",
        "home",
      ) +
      rg(
        "Draw II",
        tb("hatch", "hatch", "Hatch") +
          rb("polygon", "Boundary", `data-a="boundary"`, "Pick a point inside an enclosed area — its outline becomes a closed polyline, no fill (BOUNDARY / BPOLY)") +
          rb("hatch", "HatchEdit", `data-a="hatchedit"`, "Report the selected hatch (HATCHEDIT); HATCHEDIT <pattern> [scale] [angle] changes it, REMOVE strips it") +
          rb("grid", "Hatch Panel", `data-a="hatchpanel"`, "Open the Hatch & Boundaries panel — ANSI/ISO-style patterns with live previews, scale and angle (HATCH)") +
          tb("wipeout", "wipeout", "Wipeout") +
          tb("xline", "xline", "XLine") +
          tb("ray", "ray", "Ray"),
        "",
        "",
        "tools",
      ) +
      rg(
        "Modify",
        tb("move", "move", "Move") +
          tb("copy", "copy", "Copy") +
          tb("rotate", "rotate", "Rotate") +
          tb("scale", "scale", "Scale") +
          tb("stretch", "stretch", "Stretch") +
          tb("mirror", "mirror", "Mirror") +
          tb("offset", "offset", "Offset") +
          tb("trim", "trim", "Trim") +
          tb("extend", "extend", "Extend") +
          tb("break", "break", "Break") +
          rb("front", "To Front", `data-a="dofront"`, "Paint the selection over everything else — control what hatches and wipes cover (DRAWORDER Front)") +
          rb("back", "To Back", `data-a="doback"`, "Send the selection behind all other objects (DRAWORDER Back)"),
        "",
        "",
        "home",
      ) +
      rg(
        "Modify II",
        tb("join", "join", "Join") +
          rb("join", "Pedit", `data-a="pedit"`, "Polyline edit on the selection: PEDIT J (join) · C (close) · O (open) · R (reverse) · W <width>") +
          tb("fillet", "fillet", "Fillet") +
          tb("chamfer", "chamfer", "Chamfer") +
          tb("lengthen", "stretch", "Lengthen") +
          tb("explode", "explode", "Explode") +
          tb("align", "align", "Align") +
          tb("erase", "delete", "Erase") +
          rb("array", "Array Rect", `data-a="array-rect"`, "Create a rectangular array with row/column spacing and a rotated grid") +
          rb("array", "Array Polar", `data-a="array-polar"`, "Create a polar array with centre, item count, sweep and rotation options"),
        "",
        "",
        "tools",
      ) +
      rg(
        "Annotation",
        tb("text", "text", "Text") +
          rb("model-text", "MText", `data-a="mtext"`, "Place multiline text (MTEXT)") +
          tb("table", "table", "Table") +
          tb("leader", "tag", "Leader") +
          tb("mleader", "tag-all", "MLeader") +
          rb("text", "Edit Text", `data-a="ddedit"`, "Edit the text content of a picked TEXT / MTEXT object (ED / DDEDIT)"),
        "",
        "",
        "home",
      ) +
      rg(
        "Properties",
        `<label class="cadrb-field"><span>Color</span><select data-a="ecol"><option value="">ByLayer</option><option value="1">Red</option><option value="2">Yellow</option><option value="3">Green</option><option value="4">Cyan</option><option value="5">Blue</option><option value="6">Magenta</option><option value="7">White</option></select></label>` +
          `<label class="cadrb-field"><span>Linetype</span><select data-a="elt"><option value="">ByLayer</option><option>CONTINUOUS</option><option>DASHED</option><option>HIDDEN</option><option>CENTER</option><option>DOT</option></select></label>` +
          tb("match", "matchprop", "MatchProp") +
          tb("matchlayer", "modify", "Match Layer") +
          rb("strip", "Lineweights", `data-a="lwsettings"`, "Lineweight Settings (LWEIGHT): the weight new objects get, whether weights are drawn at all, the weight \"Default\" stands for, and the units the list is written in (CELWEIGHT, LWDISPLAY, LWDEFAULT, LWUNITS)", "cadrb--wide"),
        "cadrg__body--fields",
        "",
        "home",
      ) +
      rg(
        "Utilities",
        tb("dist", "measure", "Distance") +
          tb("area", "area", "Area") +
          tb("radius", "dim-radial", "Radius") +
          tb("coord", "spot-coord", "ID Point") +
          tb("angle", "dim-angular", "Angle") +
          tb("divide", "point", "Divide") +
          tb("measure", "measure", "Measure") +
          rb("report", "List", `data-a="list"`, "List properties of the selection (LI / LIST)"),
        "",
        "",
        "tools",
      ) +
      rg(
        "History",
        rb("undo", "Undo", `data-a="undo"`, "Undo (Ctrl+Z / U)") +
          rb("undo", "Redo", `data-a="redo"`, "Redo (Ctrl+Y)", "cadrb--flip"),
        "",
        "",
        "home",
      ) +
      rg(
        "Layers",
        rb("schedules", "Manager", `data-a="lyr-mgr"`, "drawing workspace Layer Properties Manager (LA)") +
          rb("isolate", "LayIso", `data-a="layiso"`, "Isolate the layer of a picked object — hide every other layer (LAYISO)") +
          rb("show-all", "LayUniso", `data-a="layuniso"`, "Restore the layers hidden by LAYISO (LAYUNISO)") +
          rb("masking-region", "LayOff", `data-a="layoff"`, "Turn off the layer of a picked object (LAYOFF)") +
          rb("clear", "Hide Multi", `data-a="layhidem"`, "Hide ALL layers of the current selection at once (LAYHIDEM / HM)") +
          rb("show-all", "Show Multi", `data-a="layshowm"`, "Show all layers of the selection (LAYSHOWM)") +
          rb("refresh", "Invert", `data-a="layinv"`, "Invert on/off visibility of every layer (LAYINV)") +
          rb("find", "Filter", `data-a="layfilter"`, "Hide layers by name pattern (LAYFILTER A-*)") +
          rb("report", "Lay List", `data-a="laylist"`, "List layers and ON/OFF state (LAYLIST)") +
          rb("select-all", "SelByLayer", `data-a="selbylayer"`, "Select every object on the layers of the selection (SELBYLAYER)") +
          rb("table", "Lay Stats", `data-a="layerstats"`, "Entity count per layer (LAYERSTATS)"),
        "",
        "",
        "home",
      ) +
      rg(
        "Power Tools",
        rb("select-all", "All", `data-a="selectall"`, "Select every visible object (SELECTALL)") +
          rb("clear", "Clear", `data-a="clrsel"`, "Clear the selection set (CLRSEL)") +
          rb("copy", "Copy Δ", `data-a="copyby"`, "Duplicate selection by dx,dy (COPYBY)") +
          rb("move", "Move Δ", `data-a="moveby"`, "Nudge selection by dx,dy (MOVEBY)") +
          rb("rotate", "Rotate Δ", `data-a="rotateby"`, "Rotate selection about its center (ROTATEBY)") +
          rb("scale", "Scale Δ", `data-a="scaleby"`, "Scale selection about its center (SCALEBY)") +
          rb("mirror", "Mir. X", `data-a="mirrorx"`, "Mirror about horizontal through center (MIRRORX)") +
          rb("mirror", "Mir. Y", `data-a="mirrory"`, "Mirror about vertical through center (MIRRORY)") +
          rb("align", "Align L", `data-a="alignl"`, "Align left edges (ALIGNL)") +
          rb("align", "Align R", `data-a="alignr"`, "Align right edges (ALIGNR)") +
          rb("align", "Dist.", `data-a="distribute"`, "Even spacing X or Y (DISTRIBUTE)") +
          rb("area", "BBox", `data-a="bbox"`, "Draw bounding box of selection (BBOX)") +
          rb("measure", "Len", `data-a="length"`, "Total length of selected linear objects (LENGTH)") +
          rb("area", "Area", `data-a="areasel"`, "Area of selected closed shapes (AREASEL)") +
          rb("point", "Center", `data-a="centermark"`, "Center marks on selected circles (CENTERMARK)") +
          rb("point", "Mids", `data-a="markmid"`, "Points at segment midpoints (MARKMID)") +
          rb("point", "Ints", `data-a="markint"`, "Points at intersections (MARKINT)") +
          rb("explode", "Xplode", `data-a="xplodepl"`, "Explode polylines to lines (XPLODEPL)") +
          rb("audit", "0-Len", `data-a="auditzl"`, "Remove zero-length lines (AUDITZL)") +
          rb("issues", "Help", `data-a="dwghelp"`, "DWG open troubleshooting (DWGHELP)"),
        "",
        "",
        "tools",
      ) +
      rg(
        "Styles",
        rb("insulation", "Linetypes", `data-a="lt-mgr"`, "Linetype Manager: load linetypes, set current, global scale (LT)") +
          rb("text", "Text Styles", `data-a="ts-mgr"`, "Text Style Manager: fonts, heights, presets (ST)"),
        "",
        "",
        "home",
      ) +
      rg(
        "Block",
        rb("component", "Insert", `data-a="blk-insert"`, "Insert a block from the library with scale and rotation (INSERT, I)") +
          rb("symbol", "Create", `data-a="blk-make"`, "Create a block from the selected objects (BLOCK, B)") +
          rb("file-frag", "Write Block", `data-a="blk-write"`, "Save the selected objects as a DXF file (WBLOCK, W)") +
          rb("new-family", "Library", `data-a="blk-lib"`, "List, insert, rename, delete or export blocks (BLOCKLIB)") +
          rb("delete", "Explode", `data-a="blk-explode"`, "Explode the selected polylines or block references (EXPLODE)") +
          rb("text", "Edit Attributes", `data-a="blk-attedit"`, "Edit the attribute values of a selected block reference (ATTEDIT)") +
          rb("component", "Block Editor", `data-a="blk-edit"`, "Edit a block definition in place — every reference updates (BEDIT, BE)") +
          rb("component", "Native Blocks", `data-a="blk-native"`, "Toggle: keep block references native when a DWG/DXF is opened (NATIVEBLOCKS, experimental). Applies to the next file you open; the log shows the new state.") +
          `<input type="file" data-r="blockfile" accept=".dwg,.dxf" style="display:none">`,
        "",
        "",
        "insert",
      ) +
      rg(
        "Reference",
        rb("file", "Attach", `data-a="xr-attach"`, "Attach an external DWG/DXF as a separate reference — not merged into this drawing (XATTACH)") +
          rb("folder", "Overlay", `data-a="xr-overlay"`, "Attach as an overlay: shown here, not carried into drawings that reference this one (XOVERLAY)") +
          rb("schedule", "Status", `data-a="xr-status"`, "List every reference with its status, path and unit conversion (XSTATUS)") +
          rb("import", "Reload", `data-a="xr-reload"`, "Re-read reference files from disk (XRELOAD)") +
          rb("delete", "Detach", `data-a="xr-detach"`, "Detach a reference (XDETACHN)"),
        "",
        "",
        "insert",
      ) +
      rg(
        "Images",
        rb("file", "Attach", `data-a="imgattach"`, "Supply a raster image file this drawing references - the pixels are never inside the DWG or DXF, so the file has to come from somewhere (IMAGEATTACH). Dropping an image file onto the drawing does the same thing.") +
          rb("folder", "Folder", `data-a="imgfolder"`, "Supply a whole folder of raster images at once - a drawing that arrives with its images beside it resolves them all (IMAGEFOLDER)") +
          rb("inspect", "List", `data-a="imglist"`, "Every raster the drawing references and whether its file has been supplied (IMAGELIST)"),
        "",
        "",
        "insert",
      ) +
      rg(
        "Open Drawing",
        rb("file", "DWG…", `data-a="dwg-open"`, "Open DWG drawings as new tabs — parsed locally in the reader worker (LibreDWG WASM)") +
          rb("folder", "DXF…", `data-a="dwg-open-dxf"`, "Open DXF drawings as new tabs") +
          rb("import", "JSON dump…", `data-a="dwg-jsonimp"`, "Re-import a dwg2json database dump into the editor (JSON round trip)"),
        "",
        "",
        "insert",
      ) +
      rg(
        "PDF Import",
        rb("model-curve", "PDF to Drawing…", `data-a="pdfin"`, "Convert a vector PDF into an editable drawing — parsed locally in this browser, the PDF is not uploaded (PDFIN); then QSAVE for DXF or DWGSAVE for DWG") +
        rb("export", "PDF → DWG file…", `data-a="pdftodwg"`, "Convert a vector PDF straight to a downloadable DWG (one per page, zipped when several) — converted locally, nothing is uploaded (PDFTODWG)"),
        "",
        "",
        "insert",
      ) +
      rg(
        "Import",
        rb("import", "DWG / DXF…", `data-a="import"`, "Merge a DWG or DXF file into the current drawing (IMPORT)") +
          rb("file", "File as Block", `data-a="blk-file"`, "Read a DWG / DXF as a block and place it (INSERT from file)") +
          rb("model-curve", "SVG…", `data-a="svg-import"`, "Import an SVG as polylines and circles (SVGIMPORT)") +
          `<input type="file" data-r="importfile" accept=".dwg,.dxf" style="display:none">` +
          `<input type="file" data-r="svgfile" accept=".svg,image/svg+xml" style="display:none">`,
        "",
        "",
        "insert",
      ) +
      rg(
        "Fields",
        rb("text", "Field", `data-a="ins-field"`, "Insert text computed from the drawing: date, name, length, area (FIELD)") +
          rb("table", "Table", `data-a="ins-table"`, "Draw a rows × columns table (TABLE)") +
          rb("model-text", "MText", `data-a="mtext"`, "Place multiline text (MTEXT)"),
        "",
        "",
        "insert",
      ) +
      rg(
        "Data",
        rb("quantification", "Takeoff", `data-a="takeoff2"`, "Quantity takeoff by layer and type (CSV)") +
          rb("report", "Info", `data-a="info2"`, "Drawing information"),
        "",
        "",
        "insert",
      ) +
      rg(
        "Text",
        tb("text", "text", "Text") +
          rb("model-text", "MText", `data-a="mtext"`, "Place multiline text (MTEXT)") +
          rb("find", "Find Text", `data-a="find"`, "Find and replace text in the drawing (FIND)"),
        "",
        "",
        "annotate",
      ) +
      rg(
        "Dimensions",
        tb("dim", "dim-aligned", "Aligned") +
          tb("dimlinear", "dim-linear", "Linear") +
          tb("dimord", "dim-ordinate", "Ordinate") +
          tb("dimang", "dim-angular", "Angular") +
          tb("dimarc", "dim-arclen", "Arc Len") +
          tb("dimdia", "dim-diameter", "Diameter") +
          tb("radius", "dim-radial", "Radius") +
          tb("dimcenter", "center-mark", "Center") +
          tb("dimcont", "dim-continue", "Continue") +
          tb("dimbase", "dim-baseline", "Baseline"),
        "",
        "",
        "annotate",
      ) +
      rg(
        "Markup",
        tb("redline", "detail-line", "Redline") +
          tb("cloud", "revision-cloud", "RevCloud") +
          tb("note", "text", "Note") +
          tb("calibrate", "ref-plane", "Calibrate"),
        "",
        "",
        "annotate",
      ) +
      rg(
        "Tables",
        tb("table", "table", "Table") +
          rb("schedule", "Edit Size", `data-a="tablesize"`, "Set the next table's rows × columns") +
          rb("text", "Edit Cell", `data-a="table-edit"`, "Edit a cell of the selected table (TABLEEDIT)") +
          rb("table-add-row", "Insert Row", `data-a="table-addrow"`, "Insert a row in the selected table (TABLEADDROW)") +
          rb("table-del-row", "Delete Row", `data-a="table-delrow"`, "Delete a row from the selected table (TABLEDELROW)") +
          rb("table-add-col", "Insert Column", `data-a="table-addcol"`, "Insert a column in the selected table (TABLEADDCOL)") +
          rb("table-del-col", "Delete Column", `data-a="table-delcol"`, "Delete a column from the selected table (TABLEDELCOL)") +
          rb("table-style", "Style", `data-a="table-style"`, "Set the selected table's text height and header row (TABLESTYLE)"),
        "",
        "",
        "annotate",
      ) +
      rg(
        "Navigate",
        tb("pan", "move", "Pan") +
          tb("zoomwin", "inspect", "Zoom Win") +
          rb("fit", "Extents", `data-a="ext"`, "Zoom extents (Z E)") +
          rb("recenter", "Selection", `data-a="zsel"`, "Zoom to selection") +
          rb("bounds", "Zoom Scale", `data-a="zscale"`, "Zoom by a scale factor (Z <factor>)") +
          rb("back", "Zoom Previous", `data-a="zprev"`, "Restore the previous view (Z P)"),
        "",
        "",
        "view",
      ) +
      rg(
        "Saved Views",
        rb("camera", "Save View", `data-a="vsave"`, "Save the current view under a name (VIEW S <name>)") +
          rb("view", "Restore", `data-a="vrestore"`, "Restore a saved view (VIEW R <name>)"),
        "",
        "",
        "view",
      ) +
      rg(
        "Viewports",
        tb("mview", "bounds", "MVIEW") +
          rb("viewcube", "Viewports…", `data-a="vport"`, "Edit the current layout's viewports — scale, lock and clip (VPORT)") +
          rb("settings", "Page Setup…", `data-a="pagesetup"`, "Named page setups for layouts (PAGESETUP)"),
        "",
        "",
        "view",
      ) +
      rg(
        "Visual Styles",
        `<label class="cadrb-field"><span>Background</span><select data-a="bg">${bgOpts}</select></label>` +
          rb("plan", "Layer color", `data-a="cmlayer"`, "Color mode: by layer (default)") +
          rb("circle", "B & W", `data-a="cmbw"`, "Color mode: black & white plot style") +
          rb("filled-region", "Invert", `data-a="cminv"`, "Color mode: inverted"),
        "cadrg__body--fields",
        "",
        "view",
      ) +
      rg(
        "Modes",
        rb("grid", "Grid", `data-a="grid"`, "Grid (F7)", "on") +
          rb("origin", "Snap", `data-a="snap"`, "Object snap (F3)", "on") +
          rb("origin", "Snap Modes", `data-a="snap-modes"`, "Configure endpoint, midpoint, center and other object snaps (OSNAPSET)") +
          rb("orthographic", "Ortho", `data-a="ortho"`, "Ortho (F8)") +
          rb("rotate", "UCS", `data-a="ucsview"`, "UCS display — ON opens drawings as the native app shows them; OFF shows raw world coordinates") +
          rb("dim-angular", "Polar", `data-a="polar"`, "Polar Tracking (F10)") +
          `<label class="cadrb-field"><span>Polar step</span><select data-a="polar-angle">${polarAngleOpts}</select></label>` +
          rb("dim-linear", "DYN", `data-a="dyn"`, "Dynamic Input HUD (F12)", "on") +
          rb("measure", "Quick", `data-a="quick"`, "Live length, area, radius and angle under the cursor (QMEASURE)") +
          rb("strip", "LWT", `data-a="lwt"`, "Lineweight display", "on"),
        "",
        "",
        "view",
      ) +
      rg(
        "UCS",
        tb("origin", "origin", "Origin") +
          rb("recenter", "World", `data-a="ucsworld"`, "Return the UCS to the world origin"),
        "",
        "",
        "view",
      ) +
      rg(
        "Units",
        `<label class="cadrb-field"><span>Units</span><select data-a="du">${unitOpts}</select></label>`,
        "cadrg__body--fields",
        "",
        "manage",
      ) +
      rg(
        "Drawing",
        rb("purge", "Purge", `data-a="purge"`, "Remove unused layers from the drawing (PURGE)") +
          rb("audit", "Audit", `data-a="audit"`, "Check and repair the drawing database (AUDIT / OVERKILL)") +
          rb("refresh", "Regen", `data-a="regen"`, "Regenerate the drawing (REGEN)"),
        "",
        "",
        "manage",
      ) +
      rg(
        "Layer States",
        rb("layer-state", "Save State", `data-a="lssave"`, "Snapshot all layer properties (LAYERSTATE S)") +
          rb("show-all", "Restore State", `data-a="lsrestore"`, "Restore a saved layer state (LAYERSTATE R)"),
        "",
        "",
        "manage",
      ) +
      rg(
        "DWG Inspect",
        rb("audit", "DWG Audit…", `data-a="dwg-audit"`, "Integrity report — zero-length geometry, dangling layer/style refs, empty layers (dwg_audit conformance)") +
          rb("table", "Tables…", `data-a="dwg-tables"`, "LAYER / LTYPE / STYLE / DIMSTYLE / layouts table browser") +
          rb("find", "Census…", `data-a="dwg-census"`, "Entity counts by type in model space"),
        "",
        "",
        "manage",
      ) +
      rg(
        "Plot",
        rb("print", "Plot…", `data-a="plot"`, "Plot to PDF / paper (PLOT)"),
        "",
        "",
        "output",
      ) +
      rg(
        "DWG Data",
        rb("save", "Save DXF…", `data-a="dwg-rewrite"`, "Re-save the drawing through the DXF writer") +
          rb("csv", "dwg2json", `data-a="dwg-2json"`, "Full database dump as JSON — entities, layers, tables, skipped census (dwgread -O JSON conformance)") +
          rb("spline", "dwg2SVG", `data-a="dwg-2svg"`, "Flattened 2D vector export with per-entity colors") +
          rb("topo", "dwg2geojson", `data-a="dwg-2geojson"`, "Points / lines / polygons FeatureCollection in drawing coordinates (dwg2geojson conformance)") +
          rb("print", "dwg2ps", `data-a="dwg-2ps"`, "EPS via moveto/lineto/arc — prints anywhere (dwg2ps conformance)") +
          rb("camera", "Thumbnail…", `data-a="dwg-thumb"`, "Extract the embedded preview bitmap from a DWG file — no geometry parsing (dwg_bmp conformance)"),
        "",
        "",
        "output",
      ) +
      /* ── Parametric tab — geometric + dimensional constraints ── */
      rg(
        "Geometric",
        rb("generative", "Auto Constrain", `data-a="con-auto"`, "Detect and exactify near-horizontal / near-vertical / concentric relations (AUTOCONSTRAIN)") +
          rb("anchor", "Fix", `data-a="con-fix"`, "Pin objects — edits are refused until UNFIX (FIX)") +
          rb("grid", "Horizontal", `data-a="con-hor"`, "Force the picked line level (HORIZONTAL)") +
          rb("top", "Vertical", `data-a="con-ver"`, "Force the picked line plumb (VERTICAL)") +
          rb("orthographic", "Perpendicular", `data-a="con-perp"`, "Make the second line perpendicular to the first (PERPENDICULAR)") +
          rb("ramp", "Parallel", `data-a="con-par"`, "Make the second line parallel to the first (PARALLEL)") +
          rb("circle", "Tangent", `data-a="con-tan"`, "Translate the line so it touches the circle exactly (TANGENT)") +
          rb("donut", "Concentric", `data-a="con-conc"`, "Snap the second circle onto the first one's center (CONCENTRIC)") +
          rb("conn", "Coincident", `data-a="con-coin"`, "Snap the second line's nearest endpoint onto the first (COINCIDENT)") +
          rb("mirror", "Symmetric", `data-a="con-sym"`, "Mirror the first pick about the axis line picked second (SYMMETRIC)") +
          rb("matchprop", "Equal", `data-a="con-eq"`, "Equalize lengths / radii of two objects (EQUAL)"),
        "",
        "",
        "parametric",
      ) +
      rg(
        "Dimensional",
        rb("dim-linear", "DC Linear", `data-a="dc-linear"`, "Set a line to an exact length (DCLINEAR)") +
          rb("circle", "DC Radius", `data-a="dc-radius"`, "Set a circle / arc to an exact radius (DCRADIUS)") +
          rb("donut", "DC Diameter", `data-a="dc-dia"`, "Set a circle / arc to an exact diameter (DCDIAMETER)") +
          rb("fillet", "DC Angular", `data-a="dc-ang"`, "Set the angle between two lines (DCANGULAR)"),
        "",
        "",
        "parametric",
      ) +
      rg(
        "Manage",
        rb("tag", "Constraint Bar", `data-a="con-bar"`, "Show or hide the FIX constraint markers (CONSTRAINTBAR)", "on") +
          rb("purge", "Unfix All", `data-a="con-unfixall"`, "Release every FIX constraint (DELCONSTRAINT)") +
          rb("schedule", "Solve All", `data-a="gc-solve"`, "Re-solve every recorded constraint together; reports degrees of freedom, redundant and conflicting ones (GCSOLVE)") +
          rb("text", "Constraints", `data-a="gc-list"`, "List recorded constraints and their status (GCLIST)"),
        "",
        "",
        "parametric",
      ) +
      /* ── Express Tools tab ── */
      rg(
        "Text",
        tb("txt2mtxt", "text", "TXT2MTXT") +
          tb("explodetext", "explode", "ExplodeText") +
          tb("textfit", "bounds", "TextFit") +
          tb("arctext", "ramp", "ArcText") +
          tb("textmask", "wipeout", "TextMask"),
        "",
        "",
        "express",
      ) +
      rg(
        "Modify",
        rb("slab", "Flatten", `data-a="flatten"`, "Set every object to Z = 0 (FLATTEN)") +
          rb("purge", "Overkill", `data-a="overkill"`, "Delete duplicate / overlapping objects (OVERKILL)") +
          tb("breakline", "break", "Break-line") +
          rb("copy", "Copy By", `data-a="copyby"`, "COPYBY dx dy") +
          rb("move", "Move By", `data-a="moveby"`, "MOVEBY dx dy") +
          rb("rotate", "Rotate By", `data-a="rotateby"`, "ROTATEBY degrees") +
          rb("scale", "Scale By", `data-a="scaleby"`, "SCALEBY factor") +
          rb("explode", "Xplode PL", `data-a="xplodepl"`, "Explode polylines (XPLODEPL)") +
          rb("audit", "Purge 0-Len", `data-a="auditzl"`, "Remove zero-length lines (AUDITZL)"),
        "",
        "",
        "express",
      ) +
      rg(
        "Layers",
        tb("laymrg", "workset", "LayMrg") +
          tb("laydel", "delete", "LayDel") +
          rb("walk", "LayWalk", `data-a="laywalk"`, "Walk the drawing layer by layer (LAYWALK)") +
          rb("clear", "LayFrz", `data-a="layfrz"`, "Freeze the layers of the selected objects (LAYFRZ)") +
          rb("refresh", "LayThw", `data-a="laythw"`, "Thaw every frozen layer (LAYTHW)") +
          tb("matchlayer", "matchprop", "Layer Match") +
          rb("clear", "Hide Multi", `data-a="layhidem"`, "Hide all layers of selection (LAYHIDEM)") +
          rb("show-all", "Show Multi", `data-a="layshowm"`, "Show layers of selection (LAYSHOWM)") +
          rb("refresh", "Invert Vis", `data-a="layinv"`, "Invert layer visibility (LAYINV)") +
          rb("find", "Filter", `data-a="layfilter"`, "Hide layers by pattern (LAYFILTER)") +
          rb("table", "Lay Stats", `data-a="layerstats"`, "Per-layer entity counts (LAYERSTATS)"),
        "",
        "",
        "express",
      ) +
      rg(
        "Text Tools",
        rb("text", "Text Case", `data-a="tcase"`, "Change case of selected text (TCASE)") +
          rb("find", "Replace", `data-a="treplace"`, "Find and replace inside selected text (TREPLACE)") +
          rb("schedules", "Number", `data-a="tcount"`, "Number selected text in reading order (TCOUNT)"),
        "",
        "",
        "express",
      ) +
      rg(
        "Geometry Tools",
        rb("align", "Centre X", `data-a="aligncx"`, "Centre selection on a vertical line (ALIGNCX)") +
          rb("align", "Centre Y", `data-a="aligncy"`, "Centre selection on a horizontal line (ALIGNCY)") +
          rb("point", "Snap Sel", `data-a="snapsel"`, "Round coordinates to a grid step (SNAPSEL)") +
          rb("model-curve", "Circle→PL", `data-a="circle2pl"`, "Convert circles to polylines (CIRCLE2PL)") +
          rb("point", "Vertex Pts", `data-a="pl2points"`, "Points at every vertex (PL2POINTS)"),
        "",
        "",
        "express",
      ) +
      rg(
        "Tools",
        rb("settings", "Command Aliases", `data-a="aliases"`, "Edit the command alias list (ALIASEDIT / KS)") +
          rb("insulation", "Linetypes", `data-a="lt-mgr"`, "Linetype Manager (LT)"),
        "",
        "",
        "express",
      ) +
      /* ── Collaborate tab ── */
      rg(
        "Publish",
        rb("save", "Publish All", `data-a="publish"`, "Batch-write every open drawing to DWG (PUBLISH)") +
          rb("print", "Plot…", `data-a="plot"`, "Plot this drawing to PDF / paper (PLOT)"),
        "",
        "",
        "collaborate",
      ) +
      rg(
        "Share",
        rb("camera", "Share View", `data-a="shareview"`, "Export the current view as a PNG for CDE / email (SHAREVIEW)") +
          rb("report", "DWG Version", `data-a="dwgversion"`, "Which DWG version is this file (DWGVERSION)"),
        "",
        "",
        "collaborate",
      ) +
      rg(
        "History",
        rb("timeline", "Drawing History", `data-a="dwghistory"`, "Session command history + undo depth (DWGHISTORY)"),
        "",
        "",
        "collaborate",
      ) +
      rg(
        "Standards",
        rb("check", "Check Standards", `data-a="checkstd"`, "Audit layers / linetypes / text styles (CHECKSTANDARDS)"),
        "",
        "",
        "collaborate",
      ) +
      /* ── Manage tab additions — customization + standards ── */
      rg(
        "Customization",
        rb("settings", "Aliases", `data-a="aliases"`, "Command alias editor (ALIASEDIT / KS)") +
          rb("menu", "Ribbon", `data-a="ribbon-min"`, "Minimize or restore the ribbon (double-click a tab works too)") +
          rb("crop", "Clean Screen", `data-a="cleanscreen"`, "Hide every chrome element (CLEANSCREEN)"),
        "",
        "",
        "manage",
      ) +
      rg(
        "CAD Standards",
        rb("check", "Check Standards", `data-a="checkstd"`, "Audit layers / linetypes / text styles (CHECKSTANDARDS)"),
        "",
        "",
        "manage",
      ) +
      /* ── View tab additions — palettes ── */
      rg(
        "Palettes",
        rb("property", "Properties", `data-a="props"`, "Properties inspector (PROPERTIES / PR)") +
          rb("schedules", "Layers", `data-a="lyr-mgr"`, "Layer Properties Manager (LA)") +
          rb("insulation", "Linetypes", `data-a="lt-mgr"`, "Linetype Manager (LT)") +
          rb("find", "Quick Select", `data-a="qselect"`, "Filter a selection by type / property (QSELECT)") +
          rb("text", "Find Text", `data-a="find"`, "Find and replace text (FIND)") +
          rb("bench", "QuickCalc", `data-a="cal"`, "Open the calculator (CAL / QUICKCALC)"),
        "",
        "",
        "view",
      );
    tools.querySelectorAll<HTMLButtonElement>("[data-t]").forEach((b) => (b.onclick = () => setTool(b.dataset.t as Tool)));

    Object.assign(act, {
      ext: zoomExtents,
      zsel: zoomSelection,
      help: () => toggleHelp(),
      grid: () => {
        showGrid = !showGrid;
        tools.querySelector("[data-a=grid]")!.classList.toggle("on", showGrid);
        updateStatus();
        draw();
      },
      close: () => hooks.requestClose(),
      snap: () => {
        snapOn = !snapOn;
        tools.querySelector("[data-a=snap]")!.classList.toggle("on", snapOn);
        updateStatus();
        draw();
      },
      ortho: () => {
        orthoOn = !orthoOn;
        tools.querySelector("[data-a=ortho]")!.classList.toggle("on", orthoOn);
        updateStatus();
        draw();
      },
      polar: () => setPolarTracking(!polarOn),
      "snap-modes": () => openOsnapSettings(),
      "selection-cycle": () => toggleSelectionCycling(),
      quick: () => setQuickMeasure(!quick),
      dyn: () => {
        dynOn = !dynOn;
        tools.querySelector("[data-a=dyn]")!.classList.toggle("on", dynOn);
        updateStatus();
        draw();
      },
      lwt: () => {
        lwtOn = !lwtOn;
        tools.querySelector("[data-a=lwt]")!.classList.toggle("on", lwtOn);
        updateStatus();
        draw();
      },
      lwsettings: () => openLineweightDialog(styleApi),
      undo,
      redo,
      "array-rect": () => executeDrawingCommand("ARRAY"),
      "array-polar": () => executeDrawingCommand("ARRAYPOLAR"),
      erase: eraseSelected,
      plot: openPlot,
      mview: () => executeDrawingCommand("MVIEW"),
      vport: openVportDialog,
      pagesetup: openPageSetupDialog,
      "save-dxf": saveDxf,
      "save-dwg": () => void saveDwg(),
      // Clipboard (Home › Clipboard)
      clipcopy: () => copySelection(),
      clipcut: () => {
        if (copySelection()) eraseSelected();
      },
      clippaste: () => pasteClip(),
      pasteorig: () => pasteOrig(),
      // Annotation / find
      mtext: () => {
        setTool("mtext");
        logCmd("MTEXT: click the first corner of the text column, then the opposite corner.");
      },
      find: () => void findReplace(),
      list: () => showSelectionList(),
      // Insert tab
      import: () => tools.querySelector<HTMLInputElement>("[data-r=importfile]")?.click(),
      "blk-make": () => void createBlockCmd([]),
      "blk-insert": () => void insertBlockCmd(),
      "blk-file": () => tools.querySelector<HTMLInputElement>("[data-r=blockfile]")?.click(),
      "blk-write": () => void wblockCmd(),
      "blk-lib": () => void blockLibraryCmd(),
      "blk-explode": () => explodeSelection(),
      "blk-attedit": () => executeDrawingCommand("ATTEDIT"),
      "blk-edit": () => openBlockEdit(),
      "blk-native": () => executeDrawingCommand(nativeBlocksOn() ? "NATIVEBLOCKS OFF" : "NATIVEBLOCKS ON"),
      "xr-attach": () => executeDrawingCommand("XATTACH"),
      "xr-overlay": () => executeDrawingCommand("XOVERLAY"),
      "xr-status": () => executeDrawingCommand("XSTATUS"),
      "xr-reload": () => executeDrawingCommand("XRELOAD"),
      "xr-detach": () => executeDrawingCommand("XDETACHN"),
      "svg-import": () => tools.querySelector<HTMLInputElement>("[data-r=svgfile]")?.click(),
      "ins-field": () => void fieldCmd(),
      "ins-table": () => setTool("table"),
      takeoff2: () => doTakeoff(),
      info2: () => doInfo(),
      // OpenCADStudio absorption: entity CSV export + LandXML survey import
      dataextract: () => extractEntityCsv(),
      landxmlin: () => xmlPicker?.click(),
      pdfin: () => openPdfImportPicker(),
      pdftodwg: () => { void import("./pdf-to-dwg").then((m) => m.openPdfToDwg()); },
      // View tab
      zscale: () => {
        void promptLine("Zoom Scale", "Enter a scale factor (2 = 2×, 0.5 = half)", "2").then((s) => {
          const f = parseFloat(s ?? "");
          if (Number.isFinite(f) && f > 0) {
            pushView();
            view = M.zoomAt(view, view.w / 2, view.h / 2, f);
            draw();
            logCmd(`Zoom scale factor: ${f}`);
          }
        });
      },
      zprev: () => {
        const v = history.pop();
        if (v) {
          view = { ...v, w: view.w, h: view.h };
          draw();
          logCmd("Zoom previous.");
        } else logCmd("No previous view.");
      },
      vsave: () => saveNamedView(),
      vrestore: () => restoreNamedView(),
      ucsworld: () => {
        origin = null;
        draw();
        logCmd("UCS restored to World.");
      },
      // Visual styles
      cmlayer: () => {
        cmode = "layer";
        forceColor = null;
        draw();
      },
      cmbw: () => {
        cmode = "bw";
        forceColor = null;
        draw();
      },
      cminv: () => {
        cmode = "invert";
        forceColor = null;
        draw();
      },
      // Manage tab
      purge: purgeDrawing,
      audit: () => auditDrawing(false),
      regen: () => {
        if (bounds) idx = M.buildIndex(ents, bounds);
        draw();
        logCmd("Regenerating model...");
      },
      lssave: () => saveLayerState(),
      lsrestore: () => restoreLayerState(),
      // Styles panels (Home › Layers / Styles)
      "lyr-mgr": openLayerPropertiesManager,
      "lt-mgr": () => openLinetypeManager(styleApi),
      "ts-mgr": () => openTextStyleManager(styleApi),
      // Annotate › Tables
      tablesize: () => {
        void promptLine("Table Size", "Rows and columns (e.g. 4 5)", `${tableDims.rows} ${tableDims.cols}`).then((s) => {
          const m = (s ?? "").trim().split(/\s+/).map(Number);
          if (m.length === 2 && m.every((n) => Number.isInteger(n) && n > 0 && n <= 50)) {
            tableDims = { rows: m[0], cols: m[1] };
            logCmd(`Next table: ${tableDims.rows} rows × ${tableDims.cols} columns.`);
          }
        });
      },
      "table-edit": () => executeDrawingCommand("TABLEEDIT"),
      "table-addrow": () => executeDrawingCommand("TABLEADDROW"),
      "table-delrow": () => executeDrawingCommand("TABLEDELROW"),
      "table-addcol": () => executeDrawingCommand("TABLEADDCOL"),
      "table-delcol": () => executeDrawingCommand("TABLEDELCOL"),
      "table-style": () => executeDrawingCommand("TABLESTYLE"),
      // drawing workspace expansion pack: layer isolation + quick edit shortcuts
      layiso: () => executeDrawingCommand("LAYISO"),
      layoff: () => executeDrawingCommand("LAYOFF"),
      layuniso: () => executeDrawingCommand("LAYUNISO"),
      ddedit: () => executeDrawingCommand("DDEDIT"),
      qselect: () => executeDrawingCommand("QSELECT"),
      selsim: () => executeDrawingCommand("SELECTSIMILAR"),
      pedit: () => executeDrawingCommand("PEDIT"),
      "dwg-open": () => executeDrawingCommand("DWGOPEN DWG"),
      "dwg-open-dxf": () => executeDrawingCommand("DWGOPEN DXF"),
      "dwg-jsonimp": () => executeDrawingCommand("DWGJSONIMP"),
      "dwg-rewrite": () => executeDrawingCommand("DWGREWRITE"),
      "dwg-2json": () => executeDrawingCommand("DWG2JSON"),
      "dwg-2svg": () => executeDrawingCommand("DWG2SVG"),
      "dwg-2geojson": () => executeDrawingCommand("DWG2GEOJSON"),
      "dwg-2ps": () => executeDrawingCommand("DWG2PS"),
      "dwg-audit": () => executeDrawingCommand("DWGAUDIT"),
      "dwg-tables": () => executeDrawingCommand("DWGTABLES"),
      "dwg-census": () => executeDrawingCommand("DWGCENSUS"),
      "dwg-thumb": () => executeDrawingCommand("DWGTHUMB"),
    });

    /* ── Parametric / Express Tools / Collaborate actions ── */
    Object.assign(act, {
      // Parametric — one-shot geometric constraints
      "con-auto": () => runAutoConstrain(),
      "con-bar": () => toggleConBar(),
      "con-unfixall": () => unfixAll(),
      "con-hor": () => startConstraint("horizontal"),
      "con-ver": () => startConstraint("vertical"),
      "con-perp": () => startConstraint("perpendicular"),
      "con-par": () => startConstraint("parallel"),
      "con-tan": () => startConstraint("tangent"),
      "con-conc": () => startConstraint("concentric"),
      "con-coin": () => startConstraint("coincident"),
      "con-sym": () => startConstraint("symmetric"),
      "con-eq": () => startConstraint("equal"),
      "con-fix": () => startConstraint("confix"),
      "gc-solve": () => runSolveRelations(),
      "gc-list": () => listRelations(),
      "dc-linear": () => startConstraint("dclinear"),
      "dc-radius": () => startConstraint("dcradius"),
      "dc-dia": () => startConstraint("dcdiameter"),
      "dc-ang": () => startConstraint("dcangular"),
      // Express Tools — modify / layers
      flatten: () => runFlatten(),
      layfrz: () => runLayFrz(),
      laythw: () => runLayThw(),
      laywalk: () => openLayWalk(),
      // Collaborate — publish / share / history / standards
      publish: () => publishAll(),
      shareview: () => shareView(),
      dwghistory: () => openDwgHistory(),
      checkstd: () => openCheckStandards(),
      // Manage — customization
      aliases: () => executeDrawingCommand("KS"),
      "ribbon-min": () => applyCadRibbonMinimized(!ribbonMinimized),
      cleanscreen: () => executeDrawingCommand("CLEANSCREEN"),
      // panel buttons that forward to existing commands

      // Critical gap tools — multi-layer + power tools (UI accessible)
      layhidem: () => executeDrawingCommand("LAYHIDEM"),
      layshowm: () => executeDrawingCommand("LAYSHOWM"),
      layinv: () => executeDrawingCommand("LAYINV"),
      layfilter: async () => {
        const pat = await promptLine("Hide layers by pattern", "Pattern (e.g. A-* or *WALL*)", "A-*");
        if (pat) executeDrawingCommand(`LAYFILTER ${pat}`);
      },
      laylist: () => executeDrawingCommand("LAYLIST"),
      selbylayer: () => executeDrawingCommand("SELBYLAYER"),
      layerstats: () => executeDrawingCommand("LAYERSTATS"),
      selectall: () => executeDrawingCommand("SELECTALL"),
      clrsel: () => executeDrawingCommand("CLRSEL"),
      copyby: async () => {
        const v = await promptLine("Copy by offset", "Offset dx dy", "10 0");
        if (v) executeDrawingCommand(`COPYBY ${v}`);
      },
      moveby: async () => {
        const v = await promptLine("Move by offset", "Offset dx dy", "10 0");
        if (v) executeDrawingCommand(`MOVEBY ${v}`);
      },
      rotateby: async () => {
        const v = await promptLine("Rotate by angle", "Degrees", "90");
        if (v) executeDrawingCommand(`ROTATEBY ${v}`);
      },
      scaleby: async () => {
        const v = await promptLine("Scale by factor", "Factor", "2");
        if (v) executeDrawingCommand(`SCALEBY ${v}`);
      },
      mirrorx: () => executeDrawingCommand("MIRRORX"),
      mirrory: () => executeDrawingCommand("MIRRORY"),
      alignl: () => executeDrawingCommand("ALIGNL"),
      alignr: () => executeDrawingCommand("ALIGNR"),
      distribute: async () => {
        const v = await promptLine("Distribute", "Axis (X or Y)", "X");
        if (v) executeDrawingCommand(`DISTRIBUTE ${v}`);
      },
      bbox: () => executeDrawingCommand("BBOX"),
      length: () => executeDrawingCommand("LENGTH"),
      areasel: () => executeDrawingCommand("AREASEL"),
      centermark: () => executeDrawingCommand("CENTERMARK"),
      tcase: async () => {
        const v = await promptLine("Text case", "UPPER, LOWER, TITLE or SENTENCE", "UPPER");
        if (v) executeDrawingCommand(`TCASE ${v}`);
      },
      treplace: async () => {
        const v = await promptLine("Replace in text", "Find|Replace", "old|new");
        if (v) executeDrawingCommand(`TREPLACE ${v}`);
      },
      tcount: async () => {
        const v = await promptLine("Number text", "Start Step Prefix Suffix", "1 1");
        if (v) executeDrawingCommand(`TCOUNT ${v}`);
      },
      aligncx: () => executeDrawingCommand("ALIGNCX"),
      aligncy: () => executeDrawingCommand("ALIGNCY"),
      snapsel: async () => {
        const v = await promptLine("Snap selection", "Grid step", "1");
        if (v) executeDrawingCommand(`SNAPSEL ${v}`);
      },
      circle2pl: () => executeDrawingCommand("CIRCLE2PL"),
      pl2points: () => executeDrawingCommand("PL2POINTS"),
      markmid: () => executeDrawingCommand("MARKMID"),
      markint: () => executeDrawingCommand("MARKINT"),
      xplodepl: () => executeDrawingCommand("XPLODEPL"),
      auditzl: () => executeDrawingCommand("AUDITZL"),
      dwghelp: () => executeDrawingCommand("DWGHELP"),
      overkill: () => executeDrawingCommand("OVERKILL"),
      props: () => executeDrawingCommand("PROPERTIES"),
      cal: () => executeDrawingCommand("CAL"),
      // draw order — control what hatches and wipes cover
      dofront: () => executeDrawingCommand("DRAWORDER FRONT"),
      doback: () => executeDrawingCommand("DRAWORDER BACK"),
      dwgversion: () => executeDrawingCommand("DWGVERSION"),
      // AI copilot — opens the shared AI panel docked inside this shell
      aicopilot: () => toggleCadAi(),
      // AI agent bridge — the dock that connects external AI clients
      "agent-bridge": () => {
        void import("../features/agent-bridge").then((m) => m.openAgentPanel()).catch(() => {});
      },
      // HATCH 2.0 — boundary, hatch editing, pattern panel
      boundary: () => {
        hatchMode = "boundary";
        setTool("hatch");
        logCmd("BOUNDARY: pick a point inside an enclosed area — its outline becomes a closed polyline (Esc ends).");
      },
      hatchedit: () => hatchEditCmd(),
      hatchpanel: () => {
        hatchMode = "fill";
        void showHatchPalette();
        setTool("hatch");
      },
      "aicopilot-info": () =>
        askCadAi(
          "Summarize this 2D drawing: name, units, layers, entity counts by type, and anything that looks unfinished or inconsistent.",
        ),
      imgattach: () => imageAttachCmd(),
      imgfolder: () => imageFolderCmd(),
      imglist: () => {
        buildImages(true);
        imagesEl.scrollIntoView({ block: "nearest" });
        listImages();
      },
    });

    tools.querySelectorAll<HTMLElement>("button[data-a]").forEach((b) => {
      const f = act[b.dataset.a!];
      if (f) b.onclick = f;
    });

    const importIn = tools.querySelector<HTMLInputElement>("[data-r=importfile]") ?? (console.warn("[cad] ribbon control missing: [data-r=importfile]"), document.createElement("input"));
    importIn.onchange = () => {
      const files = [...(importIn.files ?? [])];
      void (async () => {
        for (const f of files) await mergeCadFile(f);
      })();
      importIn.value = "";
    };

    const blockIn = tools.querySelector<HTMLInputElement>("[data-r=blockfile]");
    if (blockIn) blockIn.onchange = () => {
      const f = blockIn.files?.[0];
      blockIn.value = "";
      if (f) void blockFromFile(f).then((n) => { if (n) void insertBlockCmd(n); });
    };
    const svgIn = tools.querySelector<HTMLInputElement>("[data-r=svgfile]");
    if (svgIn) svgIn.onchange = () => {
      const f = svgIn.files?.[0];
      svgIn.value = "";
      if (f) void importSvgFile(f);
    };

    // A missing ribbon control must never stop the drawing from opening: warn which one and use a detached stand-in.
    const sel = (a: string) => tools.querySelector<HTMLSelectElement>(`[data-a=${a}]`) ?? (console.warn(`[cad] ribbon control missing: [data-a=${a}]`), document.createElement("select"));
    sel("bg").onchange = (e) => {
      bg = (e.target as HTMLSelectElement).value;
      draw();
    };
    sel("du").onchange = (e) => {
      du = (e.target as HTMLSelectElement).value as M.DisplayUnit;
      showProps();
      draw();
    };
    sel("polar-angle").onchange = (e) => {
      const value = Number((e.target as HTMLSelectElement).value);
      if (!setPolarAngle(value)) logCmd("POLARANG: invalid angular increment.");
    };
    sel("ecol").onchange = (e) => {
      const v = (e.target as HTMLSelectElement).value;
      applyEntityProps((en) => {
        const { rgb: _rgb, color: _c, ...rest } = en;
        return v === "" ? (rest as DxfEntity) : ({ ...rest, color: Number(v) } as DxfEntity);
      });
      logCmd(v === "" ? "Color: ByLayer" : `Color: ACI ${v}`);
      draw();
    };
    sel("elt").onchange = (e) => {
      const v = (e.target as HTMLSelectElement).value;
      applyEntityProps((en) => {
        const { lineType: _lt, ...rest } = en;
        return v === "" ? (rest as DxfEntity) : ({ ...rest, lineType: v } as DxfEntity);
      });
      logCmd(v === "" ? "Linetype: ByLayer" : `Linetype: ${v}`);
      draw();
    };
  }

  /** Applies a property mutation to the whole selection as one undoable replace. */
  function applyEntityProps(mut: (e: DxfEntity) => DxfEntity): void {
    if (!sel.size) {
      logCmd("Select objects first, then set the property.");
      return;
    }
    const before = [...sel].map((i) => ents[i]).filter((e): e is DxfEntity => !!e);
    if (!before.length) return;
    commitReplace(before, before.map(mut));
  }


  /** drawing workspace-style command prompt for the active tool and stage. */
  function toolPromptRaw(): string {
    const n = pts.length;
    switch (tool) {
      case "zoomcenter":
        return "Specify the centre point for the view:";
      case "zoomobject":
        return "Select the object to frame:";
      case "zoomdynamic":
        return "Drag to resize the view, release to accept:";
      case "line":
        return n === 0 ? "Specify first point:" : "Specify next point or [Undo]:";
      case "circle":
        if (circleMode === "2p") {
          return n === 0 ? "Specify first end point of diameter:" : "Specify second end point of diameter:";
        }
        if (circleMode === "3p") {
          return n === 0 ? "Specify first point on circle:" : n === 1 ? "Specify second point on circle:" : "Specify third point on circle:";
        }
        return n === 0 ? "Specify center point for circle or [2P/3P]:" : "Specify radius of circle:";
      case "arc":
        if (arcMode === "cse") return n === 0 ? "Specify center point for arc or [3P]:" : n === 1 ? "Specify start point of arc:" : "Specify end point of arc:";
        if (arcMode === "sce") return n === 0 ? "Specify start point of arc or [C/E]:" : n === 1 ? "Specify center point for arc:" : "Specify end point of arc:";
        if (arcMode === "sea") return n === 0 ? "Specify start point of arc or [C/E]:" : n === 1 ? "Specify end point of arc:" : "Specify included angle or [Angle/Radius]:";
        if (arcMode === "csa") return n === 0 ? "Specify center point for arc or [3P]:" : n === 1 ? "Specify start point of arc:" : "Specify included angle or chord length [Angle/Length]:";
        return n === 0 ? "Specify start point of arc or [C/E]:" : n === 1 ? "Specify second point of arc:" : "Specify end point of arc:";
      case "dimord":
        return n === 0 ? "Specify feature location:" : "Specify leader endpoint:";
      case "mtext":
        return n === 0 ? "Specify first corner of text column:" : "Specify opposite corner of text column:";
      case "rect":
        // 2D-8: AutoCAD offers the variants at the first-corner prompt.
        return n === 0 ? "Specify first corner point or [Chamfer/Elevation/Fillet/Thickness/Width/Area]:" : "Specify other corner point:";
      case "mview":
        return n === 0 ? "Specify first corner of viewport:" : "Specify opposite corner of viewport:";
      case "poly":
        // A7: the arc option waits for its second point, then its end
        // point; the other options are intercepted by handlePolyOption.
        if (polyArcStage === "mid") return "Specify second point of arc:";
        if (polyArcStage === "end") return "Specify end point of arc:";
        return n === 0 ? "Specify start point:" : "Specify next point or [Arc/Close/Undo/Width]:";
      case "cloud":
        return n === 0 ? "Specify start point:" : "Specify next point or [Close/Undo]:";
      case "dist":
        return n === 0 ? "Specify first point:" : "Specify second point:";
      case "area":
      case "chain":
        return n === 0 ? "Specify first point:" : "Specify next point or [Undo]:";
      case "fence":
        if (selectPolyMode) {
          return n === 0
            ? `Specify first polygon point (${selectPolyMode === "window" ? "WP" : "CP"}):`
            : "Specify next polygon point or [Enter to close]:";
        }
        return n === 0 ? "Specify first fence point:" : "Specify next fence point or [Enter to finish]:";
      case "lasso":
        return "Press and drag to draw the lasso loop:";
      case "select":
        return "Select objects:";
      case "pan":
        return "Press Esc or Enter to exit, or pan with the mouse:";
      case "erase":
        return "Select objects to erase:";
      case "text":
        return "Specify start point of text:";
      default:
        if (mod) return modPrompt() || "";
        if (pick) return pickPrompt() || "";
        if (tool === "offset") return offsetPrompt() || "";
        return "";
    }
  }

  /**
   * The point prompt under the command window. The prompts are fixed sentences
   * per tool and stage, so the whole set goes through domT at one place: the
   * bracketed option keys and the colon stay exactly as they are.
   */
  function toolPrompt(): string {
    return domT(toolPromptRaw());
  }

  function showAcadPrompt(msg?: string): void {
    const text = (msg ?? toolPrompt()).trim();
    acadPromptText = text;
    if (text) {
      try {
        logCmd(text);
      } catch {
        /* */
      }
    }
    try {
      updateStatus(cursor ?? undefined);
    } catch {
      /* */
    }
  }

  /**
   * drawing workspace direct distance / radius entry while a tool is waiting for a point.
   * Returns true if the numeric value was consumed.
   */
  function applyDirectDistance(value: number): boolean {
    if (!Number.isFinite(value) || value === 0) return false;
    const abs = Math.abs(value);
    if (tool === "circle" && circleMode === "center" && pts.length === 1) {
      const c = pts[0];
      addDraftEntity({
        type: "CIRCLE",
        layer: currentLayer,
        ...newObjectProps(),
        center: { x: c.x, y: c.y },
        radius: abs,
      });
      logCmd(`Circle added: radius = ${fmt(abs)}`);
      pts = [];
      showAcadPrompt();
      draw();
      return true;
    }
    if (tool === "line" && pts.length >= 1) {
      const a = pts[pts.length - 1];
      const dir = cursor ? { x: cursor.x - a.x, y: cursor.y - a.y } : { x: abs, y: 0 };
      const len = Math.hypot(dir.x, dir.y) || 1;
      const b = { x: a.x + (dir.x / len) * abs, y: a.y + (dir.y / len) * abs };
      addDraftEntity({
        type: "LINE",
        layer: currentLayer,
        ...newObjectProps(),
        start: { x: a.x, y: a.y },
        end: { x: b.x, y: b.y },
      });
      logCmd(`Line added: length = ${fmt(abs)}`);
      pts = [b];
      showAcadPrompt();
      draw();
      return true;
    }
    if (tool === "offset" && offStage === "dist") {
      offDist = abs;
      offStage = "pickObj";
      logCmd(`Offset distance = ${fmt(abs)}`);
      showAcadPrompt();
      return true;
    }
    if (tool === "lengthen" && pick) {
      pick.lenMode = "total";
      pick.lenVal = abs;
      logCmd(`LENGTHEN: total length = ${fmt(abs)}. Select an object:`);
      showAcadPrompt();
      return true;
    }
    if (pendingNumeric) {
      const f = pendingNumeric;
      pendingNumeric = null;
      f(value);
      return true;
    }
    return false;
  }

  /** End the current drawing command (Enter / space when no distance applies). */
  function endCurrentCommand(): void {
    // A11: ending FENCE finishes the fence instead of cancelling it.
    if (tool === "fence") {
      finishFence();
      return;
    }
    if (tool === "line" || tool === "poly" || tool === "cloud" || tool === "spline" || tool === "wipeout" || tool === "area" || tool === "chain") {
      if (pts.length >= 2 && (tool === "poly" || tool === "cloud" || tool === "area" || tool === "chain" || tool === "spline" || tool === "wipeout")) {
        try {
          finishMeasure();
        } catch {
          /* */
        }
      }
      pts = [];
      setTool("select");
      logCmd("Command: *Cancel*");
      return;
    }
    if (tool === "circle" || tool === "arc" || tool === "rect" || tool === "ellipse" || tool === "donut" || tool === "polygon") {
      pts = [];
      setTool("select");
      logCmd("Command: *Cancel*");
      return;
    }
    if (tool !== "select") {
      setTool("select");
    }
  }

  function setTool(t: Tool) {
    closeSelectionCycle();
    clearModState();
    clearPickState();
    // A tool change ends any armed one-shot snap override (and a
    // half-typed override key sequence) — the override applies to the
    // next pick of the tool it was armed under, nothing later.
    clearCadSnapOverride();
    clearCadOverrideKeyBuffer();
    matchSrc = null;
    tool = t;
    if (t !== "circle") circleMode = "center";
    if (t !== "arc") arcMode = "3p";
    // 2D-8: leaving RECT abandons a one-shot Area mode (the persisted
    // chamfer/fillet/width/elevation/thickness settings survive).
    if (t !== "rect") {
      rectArea = null;
      rectAreaAwaitingDim = false;
    }
    cv.focus({ preventScroll: true });
    pts = [];
    // A7: leaving PLINE drops its in-progress segments/arc; entering it
    // seeds the width from PLINEWID (the store is the default, W
    // overrides it for the next segment only).
    polySegs = [];
    polyArcMid = null;
    polyArcStage = "off";
    if (t === "poly") {
      const w = getPlineWidthStore(0);
      polyNextW = { start: w, end: w };
    }
    offsetEntity = -1;
    winStart = winNow = null;
    hover = null;
    tools.querySelectorAll<HTMLButtonElement>("[data-t]").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
    cv.style.cursor = t === "pan" ? "grab" : "crosshair";
    if (isModTool(t)) {
      if (t === "paste") {
        // Super Copy placement: the clipboard ghosts onto the cursor immediately
        // (drawing workspace PASTECLIP). The style carry-over is applied once per session,
        // before the first placement, so even the ghost renders true.
        const place = pendingPlacement;
        pendingPlacement = null;
        if (place) {
          mod = { kind: "paste", stage: "second", ghostOf: [], base: place.base, ref: null, pasteSrc: place.entities, carried: true, placedCount: 0, placeLabel: place.label };
          logCmd(`Command: _${place.label} — click to place, click again for more, Enter / Esc to finish.`);
          draw();
          return;
        }
        if (!clip || !clip.entities.length) {
          logCmd("PASTECLIP: clipboard is empty — COPYCLIP objects in any drawing tab first (Ctrl+C / Ctrl+Shift+C).");
          tool = "select";
          tools.querySelectorAll<HTMLButtonElement>("[data-t]").forEach((b) => b.classList.toggle("on", b.dataset.t === "select"));
          draw();
          return;
        }
        const anchor = cursor ?? M.screenToWorld(view, view.w / 2, view.h / 2);
        mod = { kind: "paste", stage: "second", ghostOf: [], base: { x: anchor.x, y: anchor.y }, ref: null, pasteSrc: clip.entities, carried: false, placedCount: 0 };
        logCmd(`Command: _PASTECLIP — ${clip.entities.length} object(s)${clip.sourceName ? ` from ${clip.sourceName}` : ""}. ${modPrompt()}`);
      } else {
        // Noun–verb: an existing selection skips the Select objects stage.
        mod = { kind: t, stage: sel.size ? "base" : "select", ghostOf: [...sel], base: null, ref: null };
        logCmd(`Command: _${t.toUpperCase()} ${modPrompt()}`);
      }
    } else if (t === "offset") {
      offStage = offDist == null ? "dist" : "pickObj";
      pendingNumeric = (d) => {
        offDist = Math.abs(d);
        offStage = "pickObj";
        pendingNumeric = null;
        logCmd(`Offset distance = ${fmt(offDist)}`);
        logCmd("Select object to offset:");
      };
      logCmd(`Command: _OFFSET ${offsetPrompt()}`);
    } else if (isPickTool(t)) {
      startPick(t);
      logCmd(`Command: _${t.toUpperCase()}`);
    } else if (t === "spline" || t === "wipeout" || t === "cloud") {
      logCmd(`Command: _${t.toUpperCase()} — click points, Enter / double-click to finish`);
    } else if (t === "fence") {
      logCmd("Command: _FENCE — click fence points, Enter / right-click to finish");
    } else if (t === "lasso") {
      logCmd("Command: _LASSO — press and drag a freehand loop, release to select");
    } else if (t === "polygon") {
      logCmd(`Command: _POLYGON — ${polySides} sides (type POLYGON <n> to change)`);
    } else {
      logCmd(`Command: _${t.toUpperCase()}`);
    }
    draw();
    showAcadPrompt();
  }

  function finishMeasure(closed = false) {
    if (tool === "poly" && pts.length >= 2) {
      // A7: the drafted polyline carries its bulges and widths — an arc
      // segment stays an arc and a wide segment stays wide, in the
      // drawing and in the saved DXF. (closed=true is the in-tool Close
      // option; Enter finishes open, as before.)
      const bulges = polySegs.map((s) => s.bulge);
      const startW = polySegs.map((s) => s.startW);
      const endW = polySegs.map((s) => s.endW);
      if (closed && polySegs.length) {
        // The closing edge is straight (bulge 0) and its widths continue
        // the last segment into the first — the withClosed convention.
        bulges.push(0);
        startW.push(endW[endW.length - 1]);
        endW.push(startW[0]);
      }
      const ent = Poly.buildPolylineEntity({
        layer: currentLayer,
        props: newObjectProps(),
        points: pts,
        bulges,
        startWidths: startW,
        endWidths: endW,
        closed,
      });
      results.push(`Polyline: ${fmt(Poly.polylineLength(ent))}${closed ? " (closed)" : ""}`);
      addDraftEntity(ent);
      drawn.push({ kind: "poly", pts: [...pts], bulges: polySegs.map((s) => s.bulge), closed });
      polySegs = [];
      polyArcMid = null;
      polyArcStage = "off";
    } else if (tool === "area" && pts.length >= 3) {
      results.push(`Area: ${fmt(M.polygonArea(pts), 2)}  Perimeter: ${fmt(M.pathLength(pts, true))}`);
      drawn.push({ kind: "area", pts: [...pts] });
    } else if (tool === "chain" && pts.length >= 2) {
      results.push(`Chain: ${fmt(M.pathLength(pts))}  (${pts.length - 1} segments)`);
      drawn.push({ kind: "poly", pts: [...pts] });
    } else if (tool === "cloud" && pts.length >= 2) {
      // Store revision clouds as native closed polylines, not transient markup,
      // so they participate in selection, COPY/MOVE, undo/redo, DXF and DWG export.
      const boundary = [...pts, pts[0]];
      const cloudPoints = M.revisionCloudPoints(boundary);
      if (cloudPoints.length >= 3) {
        addDraftEntity({
          type: "LWPOLYLINE",
          layer: currentLayer,
          ...newObjectProps(),
          points: cloudPoints.map((p) => ({ x: p.x, y: p.y })),
          closed: true,
        });
        results.push(`Revision cloud · ${pts.length} boundary points`);
        logCmd("Revision cloud created as a native closed polyline.");
      } else {
        logCmd("Revision cloud needs at least two distinct boundary points.");
      }
    } else if (tool === "spline" && pts.length >= 2) {
      addDraftEntity({
        type: "LWPOLYLINE",
        layer: currentLayer, ...newObjectProps(),
        points: X.catmullRom(pts),
        closed: false,
      });
      results.push(`Spline · ${pts.length} fit points, ${X.catmullRom(pts).length} segment vertices`);
      logCmd(`Spline added through ${pts.length} points.`);
    } else if (tool === "wipeout" && pts.length >= 3) {
      addDraftEntity({
        type: "LWPOLYLINE",
        layer: currentLayer, ...newObjectProps(),
        points: [...pts],
        closed: true,
        hatch: { solid: true, loops: [[...pts]], wipeout: true },
      });
      results.push(`Wipeout · ${pts.length}-sided mask`);
      logCmd("Wipeout frame added — masks everything behind it.");
    }
    pts = [];
    showMeas();
    draw();
  }

  /* ── Canvas Input Handlers ── */
  // A point typed on the command line (x,y / @dx,dy / d<a) is fed to the active tool as an exact
  // click: no object snap, grid snap, ortho, polar or tracking may move it.
  let typedWorld: M.Pt | null = null;
  let lastTypedPoint: M.Pt | null = null;
  const rawPoint = (ev: PointerEvent | MouseEvent): { sp: M.Pt; wp: M.Pt } => {
    if (typedWorld) return { sp: M.worldToScreen(view, typedWorld.x, typedWorld.y), wp: { x: typedWorld.x, y: typedWorld.y } };
    const r = cv.getBoundingClientRect();
    const sp = { x: ev.clientX - r.left, y: ev.clientY - r.top };
    return { sp, wp: M.screenToWorld(view, sp.x, sp.y) };
  };

  const snapped = (wp: M.Pt): M.Snap | null => {
    if (typedWorld) return null;
    if (!idx || !snapOn) return null;
    // drawing workspace: when a point is already picked, enable PERP against that base
    const from = pts.length ? pts[pts.length - 1] : mod?.base ? mod.base : null;
    // An armed one-shot override restricts the pick to its kind alone —
    // it bypasses the mode set (that is what an override is for).
    const modes = cadSnapOverride.active ? [cadSnapOverride.active] : [...snapModes];
    return M.findSnap(idx, ents, wp.x, wp.y, 14 / view.scale, modes, visible, from);
  };

  const constrainInputPoint = (point: M.Pt, anchor: M.Pt | null, hasObjectSnap: boolean): M.Pt => {
    if (typedWorld) return point;
    // Grid snap (F9) quantizes the raw cursor point FIRST — see
    // grid-snap.ts for the order: a real object snap wins (the caller
    // already substituted it and passes hasObjectSnap), otherwise the
    // point lands on the snap grid; ortho / polar / OTRACK then operate
    // on the quantized point. Unlike those constraints, grid snap needs
    // no anchor, so the first point of a draw snaps too.
    let p = GridSnap.resolveGridSnapPoint(point, {
      gridSnapOn,
      hasObjectSnap,
      step: GridSnap.effectiveSnapStep(userSnapStep, userGridStep, M.gridStep(view.scale)),
      origin: GridSnap.DRAWING_ORIGIN,
    });
    if (!anchor) return p;
    if (orthoOn) p = M.orthoConstrain(anchor, p);
    else if (polarOn && !hasObjectSnap) p = M.polarConstrain(anchor, p, polarAngle);
    // Reference-line tracking: snap to axis intersections from earlier points in the chain
    if (otrackOn && pts.length >= 1 && !hasObjectSnap) {
      const origins = pts.slice();
      const candidates: M.Pt[] = [];
      for (let i = 0; i < origins.length; i++) {
        for (let j = 0; j < origins.length; j++) {
          if (i === j) continue;
          candidates.push({ x: origins[i].x, y: origins[j].y });
          candidates.push({ x: origins[j].x, y: origins[i].y });
        }
      }
      // Also vs current anchor polar point
      for (const o of origins) {
        candidates.push({ x: o.x, y: p.y });
        candidates.push({ x: p.x, y: o.y });
        candidates.push({ x: o.x, y: anchor.y });
        candidates.push({ x: anchor.x, y: o.y });
      }
      const tol = 12 / Math.max(view.scale, 1e-9); // ~12 px
      let best: M.Pt | null = null;
      let bestD = tol;
      for (const c of candidates) {
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d < bestD) { bestD = d; best = c; }
      }
      refTrackSnap = best;
      if (best) p = best;
    } else {
      refTrackSnap = null;
    }
    return p;
  };

  cv.addEventListener("pointerdown", (ev) => {
    if (!doc) return;
    cv.focus();
    const { sp, wp } = rawPoint(ev);
    lastPointerScreen = sp;
    ptrs.set(ev.pointerId, sp);

    // A8: a pending PLOT Window pick consumes the click (any tool): two
    // corners set the plot window and the plot dialog re-opens with it.
    if (plotWindowPick) {
      if (ev.button !== 0) return;
      plotWindowPts.push({ x: wp.x, y: wp.y });
      if (plotWindowPts.length >= 2) {
        const [a, b] = plotWindowPts;
        plotWindow = { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) };
        plotWindowPts = [];
        plotWindowPick = false;
        logCmd(`PLOT window: ${fmt(plotWindow.maxX - plotWindow.minX)} × ${fmt(plotWindow.maxY - plotWindow.minY)}.`);
        openPlot();
      } else {
        logCmd("PLOT window: specify the opposite corner.");
      }
      return;
    }

    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      pinch = Math.hypot(a.x - b.x, a.y - b.y);
      dragging = null;
      press = null;
      return;
    }

    const capture = (id: number): void => {
      try {
        cv.setPointerCapture(id);
      } catch {
        /* synthetic / already-released pointers */
      }
    };

    if (ev.button === 1 || (ev.button === 2 && tool === "pan")) {
      ev.preventDefault();
      dragging = { x: sp.x, y: sp.y, inViewport: pointInActiveViewport(sp.x, sp.y) };
      capture(ev.pointerId);
      cv.style.cursor = "grabbing";
      pushView();
      return;
    }

    if (ev.button !== 0) return;

    // 2D-12: a Reference pick consumes the click (reference point, then
    // new point) instead of starting a band or a new grip drag.
    if (gripDrag && gripDrag.refStage !== "off") {
      const snapPoint = snapped(wp);
      const p = snapPoint ? { x: snapPoint.x, y: snapPoint.y } : wp;
      if (onGripReferenceClick(p)) return;
    }

    // A11 LASSO: press-drag a freehand loop; release selects (window /
    // crossing by drag direction). The loop reuses `pts`, so the live
    // in-progress polyline preview draws it for free.
    if (tool === "lasso") {
      pts = [{ x: wp.x, y: wp.y }];
      press = { x: sp.x, y: sp.y, moved: false, id: ev.pointerId, lasso: true };
      capture(ev.pointerId);
      return;
    }
    // drawing workspace SELECT: left-click drag always starts a selection rectangle.
    // Left → right  = WINDOW (solid blue) — only entities fully inside
    // Right → left  = CROSSING (dotted green) — any entity that touches the box
    // Shift/Ctrl adds to the current selection. Pan is middle-button or PAN tool only.
    if (tool === "box" || tool === "select") {
      // Grip editing: a click on a hotspot of the selection starts a grip drag
      // (drawing workspace blue-grip behaviour) instead of a rubber band.
      // A11: Ctrl+click is selection cycling, not gripping — the grip
      // check must not swallow it (the crossing of two lines is usually
      // also both lines' midpoint grip).
      if (!mod && !pick && !ev.ctrlKey) {
        // A9: dynamic-block parameter grips (orange diamonds) take
        // precedence over entity grips; a flip grip toggles on click.
        const dg = dynGripAt(sp);
        if (dg) {
          if (dg.param.kind === "flip") {
            toggleDynFlip(dg);
            return;
          }
          const ins = dg.scope === "instance" ? (ents[dg.i] as DxfInsert | undefined) : undefined;
          const set = dynParamStore.get(dg.scope === "instance" ? (ins?.name ?? "") : (blockEdit?.session.name ?? ""));
          const values = set ? resolvedDynValues(set, ins?.dynValues) : {};
          dynDrag = {
            grip: dg,
            origIns: ins ? { ...ins, dynValues: { ...(ins.dynValues ?? {}) } } : null,
            origValue: values[dg.param.id] ?? Dyn9.defaultDynValue(dg.param),
            moved: false,
          };
          dynGripHover = null;
          capture(ev.pointerId);
          cv.style.cursor = "grabbing";
          return;
        }
        const g = gripAt(sp);
        if (g && ents[g.i]) {
          const w0 = M.screenToWorld(view, sp.x, sp.y);
          const grips = M.entityGrips(ents[g.i]);
          const gp = grips[g.gi];
          gripDrag = {
            i: g.i, gi: g.gi, orig: ents[g.i], startW: { x: w0.x, y: w0.y }, moved: false,
            mode: "stretch",
            baseW: gp ? { x: gp.x, y: gp.y } : { x: w0.x, y: w0.y },
            refAngle: null, refDist: null, refPt: null, refStage: "off",
          };
          gripHover = null;
          capture(ev.pointerId);
          cv.style.cursor = "grabbing";
          return;
        }
      }
      press = {
        x: sp.x,
        y: sp.y,
        moved: false,
        id: ev.pointerId,
        band: true,
        add: ev.shiftKey || ev.ctrlKey,
        // A11: Ctrl+click (no Shift) cycles overlapping objects instead
        // of adding; Ctrl+drag still adds through the band.
        cycle: ev.ctrlKey && !ev.shiftKey,
      };
      capture(ev.pointerId);
      return;
    }
    if (tool === "pan") {
      press = { x: sp.x, y: sp.y, moved: false, id: ev.pointerId };
      capture(ev.pointerId);
      return;
    }
    if (tool === "zoomwin") {
      winStart = winNow = sp;
      capture(ev.pointerId);
      return;
    }
    // ZOOM Dynamic: drag to resize the view, live, release to accept.
    if (tool === "zoomdynamic") {
      pushView();
      dynStart = { y: sp.y, scale: view.scale };
      capture(ev.pointerId);
      return;
    }
    // ZOOM Center: the picked point becomes the view centre, zoom unchanged.
    if (tool === "zoomcenter") {
      const at = snapped(wp) ?? wp;
      pushView();
      view = { ...view, cx: at.x, cy: at.y };
      setTool("select");
      draw();
      updateStatus();
      logCmd(`Command: _ZOOM _CENTER — centred on ${fmt(at.x)}, ${fmt(at.y)}`);
      scheduleSessionSave();
      return;
    }
    // ZOOM Object: frame the object under the pick, with the same hit test the
    // select tool uses.
    if (tool === "zoomobject") {
      const hit = idx ? M.pickEntity(idx, ents, wp.x, wp.y, 10 / view.scale, pickable) : -1;
      const box = hit >= 0 ? M.entityBBox(ents[hit]) : null;
      if (box && Number.isFinite(box.minX + box.maxX + box.minY + box.maxY) && (box.maxX > box.minX || box.maxY > box.minY)) {
        setTool("select");
        zoomToBox(box);
        logCmd("Command: _ZOOM _OBJECT — framed the object under the pick");
        return;
      }
      logCmd("ZOOM Object: nothing there — pick an object, or Esc to cancel.", true);
      return;
    }

    // drawing workspace Modify tools (MOVE / COPY / ROTATE / MIRROR / SCALE / OFFSET)
    if (isModTool(tool) || tool === "offset") {
      const snapPoint = snapped(wp);
      let mp: M.Pt = snapPoint ? { x: snapPoint.x, y: snapPoint.y } : wp;
      const anchor = mod?.base && mod.stage === "second" ? mod.base : null;
      mp = constrainInputPoint(mp, anchor, !!snapPoint);
      if (onModPointerDown(mp)) {
        // A one-shot override is consumed by the snap pick it restricted.
        if (snapPoint && cadSnapOverride.consumeAfterSnap()) refreshSnapOverridePrompt();
        draw();
        return;
      }
    }

    // Staged cutting tools (TRIM / EXTEND / BREAK / FILLET / CHAMFER / JOIN /
    // STRETCH / ALIGN / MATCHLAYER)
    if (isPickTool(tool) && pick && onPickClick(wp)) {
      draw();
      return;
    }

    const snapPoint = snapped(wp);
    let p = snapPoint ? { x: snapPoint.x, y: snapPoint.y } : wp;
    const anchor = pts.length >= 1 ? pts[pts.length - 1] : null;
    p = constrainInputPoint(p, anchor, !!snapPoint);

    switch (tool as Tool) {
      case "line": {
        pts.push(p);
        if (pts.length === 2) {
          addDraftEntity({
            type: "LINE",
            layer: currentLayer, ...newObjectProps(),
            start: { x: pts[0].x, y: pts[0].y },
            end: { x: pts[1].x, y: pts[1].y },
          });
          logCmd(`Line added: length = ${fmt(M.distance(pts[0], pts[1]))}`);
          pts = [p]; // Chain next line like drawing workspace
        }
        showAcadPrompt();
        break;
      }
      case "mline": {
        pts.push(p);
        if (pts.length === 2) {
          const pair = AcadParity.mlinePair(pts[0], pts[1], mlineWidth, currentLayer, newObjectProps());
          addEntities(pair);
          logCmd(`${domT("MLINE: width")}=${mlineWidth}, ${domT("length")}=${fmt(M.distance(pts[0], pts[1]))}`);
          pts = [p];
        }
        showAcadPrompt();
        break;
      }
      case "copybase": {
        copyBasePt = { x: p.x, y: p.y };
        // Snapshot selection to clipboard with base
        try {
          const members = [...sel].map((i) => ents[i]).filter(Boolean) as DxfEntity[];
          if (members.length) {
            const payload = JSON.stringify({
              base: copyBasePt,
              entities: members,
            });
            localStorage.setItem("obs.cad.copybase", payload);
            logCmd(`COPYBASE: ${members.length} object(s), base (${fmt(p.x)},${fmt(p.y)}). Use PASTE / PASTEBLOCK.`);
          } else logCmd("COPYBASE: nothing selected.");
        } catch (err) {
          logCmd(`COPYBASE failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        setTool("select");
        pts = [];
        break;
      }
      case "box3d": {
        const { w, d, h } = box3dDimensions;
        const boxPoints: { x: number; y: number }[] = [
          { x: p.x, y: p.y },
          { x: p.x + w, y: p.y },
          { x: p.x + w, y: p.y + d },
          { x: p.x, y: p.y + d },
        ];
        const poly: DxfEntity = {
          type: "LWPOLYLINE",
          layer: currentLayer,
          ...newObjectProps(),
          closed: true,
          points: boxPoints,
          meta: { solid: true, extrudeHeight: h, solidKind: "box" },
        } as DxfEntity;
        addDraftEntity(poly);
        const mesh = PolyBool.extrudeMesh(boxPoints, h);
        solidMeshes.push({ id: `box_${Date.now()}`, ...mesh, height: h });
        logCmd(`BOX solid ${w}×${d}×${h} placed.`);
        setTool("select");
        pts = [];
        break;
      }
      case "cyl3d": {
        const { r, h } = cylinder3dDimensions;
        const ptsC: { x: number; y: number }[] = [];
        for (let i = 0; i < 32; i++) {
          const a = (i / 32) * Math.PI * 2;
          ptsC.push({ x: p.x + r * Math.cos(a), y: p.y + r * Math.sin(a) });
        }
        const poly: DxfEntity = {
          type: "LWPOLYLINE",
          layer: currentLayer,
          ...newObjectProps(),
          closed: true,
          points: ptsC,
          meta: { solid: true, extrudeHeight: h, solidKind: "cylinder" },
        } as DxfEntity;
        addDraftEntity(poly);
        const mesh = PolyBool.extrudeMesh(ptsC, h);
        solidMeshes.push({ id: `cyl_${Date.now()}`, ...mesh, height: h });
        logCmd(`CYLINDER solid r=${r} h=${h} placed.`);
        setTool("select");
        pts = [];
        break;
      }
      case "pasteblock": {
        try {
          const raw = localStorage.getItem("obs.cad.copybase") || localStorage.getItem("obs.cad.clipboard");
          if (!raw) { logCmd("PASTEBLOCK: clipboard empty — use COPYBASE or COPYCLIP first."); setTool("select"); break; }
          const data = JSON.parse(raw);
          const list = (data.entities || data) as DxfEntity[];
          const base = data.base || { x: 0, y: 0 };
          const dx = p.x - base.x, dy = p.y - base.y;
          const moved = list.map((e) => X.translateEnt(e, dx, dy));
          const nm = `PasteBlock_${Date.now().toString(36)}`;
          const def = makeBlock(nm, moved, { x: p.x, y: p.y }, doc?.layers as any, "PASTEBLOCK");
          blockLib.add(def, true);
          persistBlockLib();
          const placed = instantiateBlock(def, def.base, { scale: 1, rotation: 0 });
          addEntities(placed);
          logCmd(`PASTEBLOCK: created block "${nm}" and inserted at pick.`);
        } catch (err) {
          logCmd(`PASTEBLOCK failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        setTool("select");
        pts = [];
        break;
      }
      case "circle": {
        pts.push(p);
        if (circleMode === "2p" && pts.length === 2) {
          const [a, b] = pts;
          const cx = (a.x + b.x) / 2,
            cy = (a.y + b.y) / 2;
          const r = M.distance(a, b) / 2;
          if (r > 1e-12) {
            addDraftEntity({
              type: "CIRCLE",
              layer: currentLayer,
              ...newObjectProps(),
              center: { x: cx, y: cy },
              radius: r,
            });
            logCmd(`Circle added (2P): diameter = ${fmt(2 * r)}`);
          }
          pts = [];
          showAcadPrompt();
        } else if (circleMode === "3p" && pts.length === 3) {
          const [a, b, c] = pts;
          // Circumcircle of triangle abc
          const D = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
          if (Math.abs(D) > 1e-12) {
            const a2 = a.x * a.x + a.y * a.y,
              b2 = b.x * b.x + b.y * b.y,
              c2 = c.x * c.x + c.y * c.y;
            const ux = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / D;
            const uy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / D;
            const r = Math.hypot(ux - a.x, uy - a.y);
            addDraftEntity({
              type: "CIRCLE",
              layer: currentLayer,
              ...newObjectProps(),
              center: { x: ux, y: uy },
              radius: r,
            });
            logCmd(`Circle added (3P): radius = ${fmt(r)}`);
          } else logCmd("CIRCLE 3P: points are collinear.");
          pts = [];
          showAcadPrompt();
        } else if (circleMode === "center" && pts.length === 2) {
          const r = M.distance(pts[0], pts[1]);
          addDraftEntity({
            type: "CIRCLE",
            layer: currentLayer,
            ...newObjectProps(),
            center: { x: pts[0].x, y: pts[0].y },
            radius: r,
          });
          logCmd(`Circle added: radius = ${fmt(r)}`);
          pts = [];
          showAcadPrompt();
        } else {
          showAcadPrompt();
        }
        break;
      }
      case "rect": {
        pts.push(p);
        if (pts.length === 2) {
          const p1 = pts[0],
            p2 = pts[1];
          // 2D-8: chamfer/fillet/width/elevation/thickness are the
          // persisted settings; Area is one-shot and the second pick
          // fixes only the direction of the length side.
          const opts: Rect.RectOptions = {
            ...(rectChamfer ? { chamfer: rectChamfer } : {}),
            ...(rectFillet != null && rectFillet > 0 ? { fillet: rectFillet } : {}),
            ...(rectWidth > 0 ? { width: rectWidth } : {}),
            ...(rectElevation !== 0 ? { elevation: rectElevation } : {}),
            ...(rectThickness > 0 ? { thickness: rectThickness } : {}),
          };
          let built: Rect.RectBuild;
          let label: string;
          if (rectArea) {
            const area = rectArea;
            const fixed =
              "length" in area
                ? { kind: "length" as const, value: area.length }
                : { kind: "width" as const, value: area.width };
            const sized = Rect.buildRectArea(p1, p2, area.area, fixed, opts);
            built = sized.build;
            label = `Rectangle added: ${fmt(sized.length)} × ${fmt(sized.width)} (area ${fmt(area.area)})`;
            rectArea = null;
          } else {
            built = Rect.buildRect(Rect.axisCorners(p1, p2), opts);
            label = `Rectangle added: ${fmt(Math.abs(p2.x - p1.x))} × ${fmt(Math.abs(p2.y - p1.y))}`;
          }
          const notes: string[] = [];
          if (built.appliedFillet != null) {
            notes.push(`fillet r=${fmt(built.appliedFillet)}`);
            if (rectFillet != null && built.appliedFillet < rectFillet) {
              logCmd(`${domT("RECT: fillet radius clamped to")} ${fmt(built.appliedFillet)} ${domT("(half the shorter side).")}`);
            }
          }
          if (built.appliedChamfer) {
            notes.push(`chamfer ${fmt(built.appliedChamfer.d1)} × ${fmt(built.appliedChamfer.d2)}`);
            if (
              rectChamfer &&
              (built.appliedChamfer.d1 < rectChamfer.d1 || built.appliedChamfer.d2 < rectChamfer.d2)
            ) {
              logCmd(
                `${domT("RECT: chamfer distances clamped to")} ${fmt(built.appliedChamfer.d1)} × ${fmt(built.appliedChamfer.d2)} ${domT("(half the side).")}`,
              );
            }
          }
          if (built.width) notes.push(`width ${fmt(built.width)}`);
          if (built.elevation) notes.push(`elevation ${fmt(built.elevation)}`);
          if (built.thickness) notes.push(`thickness ${fmt(built.thickness)}`);
          addDraftEntity({
            type: "LWPOLYLINE",
            layer: currentLayer, ...newObjectProps(),
            points: built.points,
            closed: true,
            ...(built.bulges ? { bulges: built.bulges } : {}),
            ...(built.width ? { width: built.width } : {}),
            ...(built.elevation ? { elevation: built.elevation } : {}),
            ...(built.thickness ? { thickness: built.thickness } : {}),
          });
          logCmd(notes.length ? `${label} (${notes.join(", ")})` : label);
          pts = [];
        }
        break;
      }
      case "mview": {
        pts.push(p);
        if (pts.length === 2) {
          const rect = {
            minX: Math.min(pts[0].x, pts[1].x),
            minY: Math.min(pts[0].y, pts[1].y),
            maxX: Math.max(pts[0].x, pts[1].x),
            maxY: Math.max(pts[0].y, pts[1].y),
          };
          pts = [];
          openMviewDialog(rect);
        }
        break;
      }
      case "dist": {
        pts.push(p);
        if (pts.length === 2) {
          const d = M.distance(pts[0], pts[1]);
          const ang = M.norm360Deg(pts[0], pts[1]);
          const msg = `Distance = ${fmt(d)}, Angle in XY Plane = ${ang.toFixed(2)}°, Delta X = ${fmt(
            Math.abs(pts[1].x - pts[0].x),
          )}, Delta Y = ${fmt(Math.abs(pts[1].y - pts[0].y))}`;
          results.push(msg);
          drawn.push({ kind: "dist", pts: [...pts] });
          pts = [];
          showMeas();
          logCmd(msg);
        }
        break;
      }
      case "dim":
      case "dimlinear": {
        pts.push(p);
        if (pts.length === 2) {
          const dx = Math.abs(pts[1].x - pts[0].x), dy = Math.abs(pts[1].y - pts[0].y);
          const measured = tool === "dimlinear" ? Math.max(dx, dy) : M.distance(pts[0], pts[1]);
          if (measured < 1e-9) { logCmd("Dimension: points must be different."); pts = []; break; }
          logCmd("Specify dimension line location (third point):");
          showAcadPrompt();
        } else if (pts.length === 3) {
          const first = pts[0], second = pts[1], placement = pts[2];
          const entities = createDimEntities({
            first, second, placement,
            mode: tool === "dimlinear" ? "linear" : "aligned",
            // AutoCAD reads the direction from where the dimension line goes:
            // above or below the points measures dx, to the side measures dy.
            ...(tool === "dimlinear" ? { axis: DIM.linearAxis(first, second, placement) } : {}),
          });
          if (entities.length) {
            addEntities(entities);
            const rec = dimRecords.get(entities[0].meta?.dimId ?? "");
            if (rec) {
              lastLinearRecord = rec;
              lastBaselineRecord = null; // fresh root for DIMBASELINE stacking
            }
            const style = currentDimStyle();
            // Report exactly what the entity shows — dimTextFor honours the
            // style suffix and skips the automatic unit label when present.
            const label = rec ? dimReportLabel(rec, style) : "";
            results.push("Dimension: " + label);
            drawn.push({ kind: "dist", pts: [first, second], label });
            logCmd((tool === "dimlinear" ? "DIMLINEAR" : "DIMALIGNED") + ": " + label + ". Dimension placed [" + style.name + "].");
          } else logCmd("Dimension could not be created — check the picked points.");
          pts = [];
          showMeas();
        }
        break;
      }
      case "dimord": {
        pts.push(p);
        if (pts.length === 2) {
          const feature = pts[0], leaderEnd = pts[1];
          const axis = Ann.ordinateAxis(feature, leaderEnd);
          const entities = createDimEntities({
            first: feature, second: leaderEnd, placement: leaderEnd,
            mode: "ordinate", axis,
          });
          if (entities.length) {
            addEntities(entities);
            const rec = dimRecords.get(entities[0].meta?.dimId ?? "");
            const style = currentDimStyle();
            const label = rec ? dimReportLabel(rec, style) : "";
            results.push("Ordinate dimension: " + label);
            drawn.push({ kind: "dist", pts: [feature, leaderEnd], label });
            logCmd(`DIMORDINATE (${axis === "x" ? "X" : "Y"}): ${label}. Dimension placed [${style.name}].`);
          } else logCmd("Dimension could not be created — check the picked points.");
          pts = [];
          showMeas();
        }
        break;
      }
      case "coord": {
        const u = M.unitLabel(doc.units, du);
        const msg = `Point: X = ${M.convertLength(p.x * scaleCal, doc.units, du).toFixed(4)} ${u}, Y = ${M.convertLength(
          p.y * scaleCal,
          doc.units,
          du,
        ).toFixed(4)} ${u}, Z = 0.0000`;
        results.push(msg);
        drawn.push({ kind: "coord", pts: [p] });
        showMeas();
        logCmd(msg);
        break;
      }
      case "fence": {
        pts.push(p);
        showAcadPrompt();
        break;
      }
      case "poly": {
        // A7: arc segments (A option) and per-segment widths ride
        // alongside the points; each segment starts at the previous
        // segment's end width, like AutoCAD.
        if (polyArcStage === "mid") {
          polyArcMid = p;
          polyArcStage = "end";
          logCmd("PLINE: specify the arc's end point.");
          showAcadPrompt();
          break;
        }
        if (polyArcStage === "end" && polyArcMid) {
          const start = pts[pts.length - 1];
          const bulge = Poly.arcSegmentBulge(start, polyArcMid, p);
          pts.push(p);
          polySegs.push({ bulge: bulge ?? 0, startW: polyNextW.start, endW: polyNextW.end });
          polyNextW = { start: polyNextW.end, end: polyNextW.end };
          logCmd(bulge ? "PLINE: arc segment added." : "PLINE: arc points are collinear — straight segment instead.");
          polyArcMid = null;
          polyArcStage = "off";
          showAcadPrompt();
          break;
        }
        pts.push(p);
        if (pts.length >= 2) {
          polySegs.push({ bulge: 0, startW: polyNextW.start, endW: polyNextW.end });
          polyNextW = { start: polyNextW.end, end: polyNextW.end };
        }
        break;
      }
      case "area":
      case "chain":
      case "cloud":
        pts.push(p);
        break;
      case "angle":
        pts.push(p);
        if (pts.length === 3) {
          const a = M.angleAt(pts[1], pts[0], pts[2]);
          results.push(`Angle: ${a.toFixed(2)}°`);
          drawn.push({ kind: "angle", pts: [...pts] });
          pts = [];
          showMeas();
        }
        break;
      case "radius": {
        // DIMRADIUS: committed associative radial dimension — runs from the
        // centre to the picked edge and reads R<radius> under the active style.
        const ri = idx ? M.pickEntity(idx, ents, wp.x, wp.y, 10 / view.scale, visible) : -1;
        if (ri >= 0) {
          const e = ents[ri];
          if (e.type === "CIRCLE" || e.type === "ARC") {
            const len = Math.hypot(wp.x - e.center.x, wp.y - e.center.y) || 1;
            const edge = { x: e.center.x + (e.radius * (wp.x - e.center.x)) / len, y: e.center.y + (e.radius * (wp.y - e.center.y)) / len };
            const entities = createDimEntities({ first: e.center, second: edge, placement: edge, mode: "radial" });
            if (entities.length) {
              addEntities(entities);
              const rec = dimRecords.get(entities[0].meta?.dimId ?? "");
              const label = rec ? dimReportLabel(rec, currentDimStyle()) : "";
              results.push(`Radius: ${label}`);
              showMeas();
              logCmd(`DIMRADIUS: ${label} placed [${currentDimStyle().name}].`);
            } else logCmd("DIMRADIUS: could not place the dimension.");
          } else logCmd("DIMRADIUS: pick a circle or arc.");
        }
        break;
      }
      case "arc": {
        pts.push(p);
        if (arcMode === "sea" || arcMode === "csa") {
          // Start-end / centre-start: the arc is completed by a typed
          // angle, radius or length (pendingNumeric), not a third click.
          if (pts.length === 3) {
            pts.pop();
            logCmd(arcMode === "sea" ? "ARC: type A for angle or R for radius." : "ARC: type A for angle or L for chord length.");
          }
          showAcadPrompt();
          break;
        }
        if (pts.length === 3) {
          let def: Ann.ArcDef | null = null;
          let label = "Arc added";
          if (arcMode === "3p") {
            def = Ann.arcFrom3Points(pts[0], pts[1], pts[2]);
          } else if (arcMode === "cse") {
            def = Ann.arcFromStartCenterEnd(pts[1], pts[0], pts[2]);
            label = "Arc added (centre-start-end)";
          } else if (arcMode === "sce") {
            def = Ann.arcFromStartCenterEnd(pts[0], pts[1], pts[2]);
            label = "Arc added (start-centre-end)";
          }
          if (def) {
            addDraftEntity({ type: "ARC", layer: currentLayer, ...newObjectProps(), center: def.center, radius: def.radius, startAngle: def.startAngle, endAngle: def.endAngle });
            logCmd(`${label}: R=${fmt(def.radius)}`);
          } else {
            logCmd("ARC: points are collinear or degenerate — no arc.");
          }
          pts = [];
          showAcadPrompt();
        }
        break;
      }
      case "note": {
        const notePt = p;
        void promptLine("Text note", "Enter text note", "Note").then((t) => {
          if (t) {
            markups.push({ kind: "note", pts: [notePt], text: t });
            results.push(`Note: ${t}`);
            showMeas();
          }
          draw();
        });
        break;
      }
      case "leader": {
        pts.push(p);
        if (pts.length === 2) {
          const leaderPts = [...pts];
          pts = [];
          void promptLine("Leader", "Enter leader text", "").then((t) => {
            if (!t) { draw(); return; }
            // A leader is a persistent entity now (A10): arrowhead + line
            // + text, selectable, undoable, and saved to DXF — not a
            // transient markup. (Markup leaders still render for loaded
            // .markups.json files.)
            const [tip, landing] = leaderPts;
            const span = bounds ? Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) : 0;
            const h = span > 0 ? span / 100 : 2;
            // 2D-30: the arrowhead is baked geometry, so it is sized by the
            // annotation scale at creation (the TEXT keeps its nominal
            // height — the paint path scales TEXT by annoScale).
            const arrowSize = Math.max(h * 2.5, h) * annoScale;
            const arrow = Ann.buildLeaderArrowhead(tip, landing, arrowSize);
            const parts: DxfEntity[] = [
              { type: "LINE", layer: currentLayer, ...newObjectProps(), start: { x: tip.x, y: tip.y }, end: { x: landing.x, y: landing.y } },
              { type: "TEXT", layer: currentLayer, ...newObjectProps(), position: { x: landing.x + h * 0.25, y: landing.y + h * 0.25 }, height: h, value: t },
            ];
            if (arrow) parts.unshift({ ...arrow, layer: currentLayer, ...newObjectProps() });
            addEntities(parts);
            results.push(`Leader: ${t}`);
            showMeas();
            logCmd(`Leader added: "${t}".`);
            draw();
          });
        }
        break;
      }
      case "calibrate": {
        pts.push(p);
        if (pts.length === 2) {
          const cur = M.distance(pts[0], pts[1]);
          pts = [];
          void promptLine("Calibrate", "Enter known real distance for calibration", cur.toFixed(3)).then((knownStr) => {
            if (knownStr) {
              const known = parseFloat(knownStr);
              if (!isNaN(known) && known > 0 && cur > 0) {
                scaleCal = scaleCal * (known / cur);
                results.push(`Calibrated: 1 drawing unit = ${scaleCal.toFixed(4)} real units`);
                showMeas();
                logCmd(`Calibrated: scale factor = ${scaleCal.toFixed(4)}`);
              }
            }
            draw();
          });
        }
        break;
      }
      case "text": {
        void placeText(styleApi, p);
        logCmd("Text dialog open — type the text in the dialog and choose Place text (Cancel or Esc closes it).");
        break;
      }
      case "mtext": {
        pts.push(p);
        if (pts.length === 2) {
          // Column width is the horizontal span of the two corners; the
          // first corner is the anchor and the column grows downward.
          const width = Math.max(Math.abs(pts[1].x - pts[0].x), 1);
          const corner = pts[0];
          pts = [];
          void placeMText(styleApi, corner, width);
        }
        break;
      }
      case "match": {
        const mi = idx ? M.pickEntity(idx, ents, wp.x, wp.y, 10 / view.scale, pickable) : -1;
        if (mi < 0) break;
        if (!matchSrc) {
          matchSrc = ents[mi];
          logCmd("MATCHPROP: source selected. Click destination objects (Esc to finish).");
        } else if (ents[mi] !== matchSrc) {
          matchProperties(styleApi, matchSrc, [mi]);
        }
        break;
      }
      case "erase": {
        const i = idx ? M.pickEntity(idx, ents, wp.x, wp.y, 10 / view.scale, pickable) : -1;
        if (i >= 0) {
          setSel([i]);
          eraseSelected();
        }
        break;
      }
      case "polygon": {
        pts.push(p);
        if (pts.length === 2) {
          const r = M.distance(pts[0], pts[1]);
          addDraftEntity({
            type: "LWPOLYLINE",
            layer: currentLayer, ...newObjectProps(),
            points: X.polygonLoop(pts[0].x, pts[0].y, r, polySides),
            closed: true,
          });
          logCmd(`Polygon added: ${polySides} sides, R = ${fmt(r)}`);
          pts = [];
        }
        break;
      }
      case "spline":
      case "wipeout":
        pts.push(p);
        break;
      case "ellipse": {
        pts.push(p);
        if (pts.length === 3) {
          const [c, a1, a2] = pts;
          const rx = M.distance(c, a1);
          // second axis: perpendicular distance from a2 to the line c→a1
          const ang = Math.atan2(a1.y - c.y, a1.x - c.x);
          const dx = a2.x - c.x,
            dy = a2.y - c.y;
          const perp = -dx * Math.sin(ang) + dy * Math.cos(ang);
          const ry = Math.abs(perp);
          if (rx > 1e-9 && ry > 1e-9) {
            addDraftEntity({
              type: "LWPOLYLINE",
              layer: currentLayer, ...newObjectProps(),
              points: X.ellipseLoop(c.x, c.y, rx, ry, 48, (ang * 180) / Math.PI),
              closed: true,
            });
            logCmd(`Ellipse added: ${fmt(2 * rx)} × ${fmt(2 * ry)}, major axis at ${((ang * 180) / Math.PI).toFixed(1)}°`);
          }
          pts = [];
        }
        break;
      }
      case "donut": {
        pts.push(p);
        if (pts.length === 2) {
          const rOut = M.distance(pts[0], pts[1]);
          const rIn = rOut * 0.5;
          const [outer, inner] = X.donutLoops(pts[0].x, pts[0].y, rOut, rIn);
          addDraftEntity({
            type: "LWPOLYLINE",
            layer: currentLayer, ...newObjectProps(),
            points: outer,
            closed: true,
            hatch: { solid: true, pattern: "SOLID", loops: [outer, inner], wipeout: false },
          });
          logCmd(`Donut added: outer ${fmt(2 * rOut)}, inner ${fmt(2 * rIn)}`);
          pts = [];
        }
        break;
      }
      case "point": {
        addDraftEntity({ type: "POINT", layer: currentLayer, ...newObjectProps(), position: { x: p.x, y: p.y } });
        logCmd(`Point at ${fmt(p.x)}, ${fmt(p.y)}`);
        break;
      }
      case "hatch": {
        const hi = idx ? M.pickEntity(idx, ents, wp.x, wp.y, 10 / view.scale, visible) : -1;
        const picked = hi >= 0 ? ents[hi] : undefined;
        const poly = picked && picked.type === "LWPOLYLINE" ? picked : undefined;
        if (hatchMode === "boundary") {
          // BOUNDARY / BPOLY: outline only, no fill. The entity pick is ignored —
          // the click point decides the region, like the fill path.
          const res = detectBoundaryAt(wp);
          if (!res.ok) {
            logCmd(
              res.reason === "too-complex"
                ? `BOUNDARY: ${res.segs} open segments exceed the face-tracing limit — hatch from a closed polyline instead.`
                : "BOUNDARY: no enclosed area found around that point — the outline must close (text and construction lines do not count).",
            );
            break;
          }
          addDraftEntity({ type: "LWPOLYLINE", layer: currentLayer, ...newObjectProps(), points: res.loop, closed: true });
          logCmd(
            `BOUNDARY: closed polyline created — area ${fmt(res.area)}, perimeter ${fmt(res.perimeter)} (${res.source === "entity" ? "from the enclosing object" : "traced through crossings"}).`,
          );
          hatchMode = "fill";
          break;
        }
        if (poly?.closed && poly.hatch) {
          commitReplace([poly], [{ ...poly, hatch: undefined }]);
          logCmd("HATCH: hatch removed (toggle).");
          break;
        }
        if (poly?.closed) {
          commitReplace([poly], [{ ...poly, hatch: authoredHatchFor([poly.points]) }]);
          logCmd(`HATCH: ${hatchLabel()} hatch applied to the closed polyline. Pick it again to remove.`);
          break;
        }
        if (picked) {
          logCmd("HATCH: that object is not a closed polyline — pick inside an enclosed area instead (rooms of loose lines work too).");
          break;
        }
        const res = detectLoopsHere(wp);
        if (!res.ok) {
          logCmd(
            res.reason === "too-complex"
              ? `HATCH: ${res.segs} open segments exceed the face-tracing limit — hatch from a closed polyline instead.`
              : "HATCH: no boundary found around that point — pick a closed polyline, or a point inside a fully enclosed area (text and construction lines do not count).",
          );
          break;
        }
        const loops = islandLoopsFor(res, hatchDefaults.island);
        addDraftEntity({
          type: "LWPOLYLINE",
          layer: currentLayer,
          ...newObjectProps(),
          points: loops[0],
          closed: true,
          hatch: authoredHatchFor(loops, hatchDefaults.island),
        });
        logCmd(
          `HATCH: ${hatchLabel()} — boundary ${res.source === "entity" ? "from the enclosing object" : "traced through crossings"}, area ${fmt(res.area)}.${islandNote(res)}`,
        );
        break;
      }
      case "xline": {
        pts.push(p);
        if (pts.length === 2) {
          const [a, b] = pts;
          const dx = b.x - a.x,
            dy = b.y - a.y;
          const len = Math.hypot(dx, dy) || 1;
          const R = 1e6;
          addDraftEntity({
            type: "LINE",
            layer: currentLayer, ...newObjectProps(),
            start: { x: a.x - (dx / len) * R, y: a.y - (dy / len) * R },
            end: { x: a.x + (dx / len) * R, y: a.y + (dy / len) * R },
          });
          logCmd("XLine added: infinite construction line.");
          pts = [];
        }
        break;
      }
      case "ray": {
        pts.push(p);
        if (pts.length === 2) {
          const [a, b] = pts;
          const dx = b.x - a.x,
            dy = b.y - a.y;
          const len = Math.hypot(dx, dy) || 1;
          const R = 1e6;
          addDraftEntity({
            type: "LINE",
            layer: currentLayer, ...newObjectProps(),
            start: { x: a.x, y: a.y },
            end: { x: a.x + (dx / len) * R, y: a.y + (dy / len) * R },
          });
          logCmd("Ray added: one-sided construction ray.");
          pts = [];
        }
        break;
      }
      case "dimang": {
        pts.push(p);
        if (pts.length === 3) {
          const [v, a, b] = pts;
          // Committed associative dimension: angular sweep from ray v→a to ray v→b.
          const entities = createDimEntities({ first: v, second: a, placement: b, mode: "angular" });
          if (entities.length) {
            addEntities(entities);
            const label = DIM.formatAngleMeasurement(DIM.measureRecord({ mode: "angular", p1: v, p2: a, placement: b }), currentDimStyle());
            results.push(`Angular dimension: ${label}`);
            logCmd(`DIMANGULAR: ${label} placed [${currentDimStyle().name}].`);
          } else logCmd("DIMANGULAR: the points must define two different rays.");
          pts = [];
          showMeas();
        }
        break;
      }
      case "dimarc": {
        const ai = idx ? M.pickEntity(idx, ents, wp.x, wp.y, 10 / view.scale, visible) : -1;
        if (ai >= 0) {
          const e = ents[ai];
          if (e.type === "ARC") {
            const sm = { x: e.center.x + e.radius * Math.cos((e.startAngle * Math.PI) / 180), y: e.center.y + e.radius * Math.sin((e.startAngle * Math.PI) / 180) };
            const em = { x: e.center.x + e.radius * Math.cos((e.endAngle * Math.PI) / 180), y: e.center.y + e.radius * Math.sin((e.endAngle * Math.PI) / 180) };
            // Committed associative arc-length dimension along the picked arc.
            const entities = createDimEntities({ first: e.center, second: sm, placement: em, mode: "arclen" });
            if (entities.length) {
              addEntities(entities);
              const rec = dimRecords.get(entities[0].meta?.dimId ?? "");
              const label = rec ? dimReportLabel(rec, currentDimStyle()) : "";
              results.push(`Arc length: ${label}`);
              showMeas();
              logCmd(`DIMARC: ${label} placed [${currentDimStyle().name}].`);
            } else logCmd("DIMARC: could not place the dimension on this arc.");
          } else logCmd("DIMARC: pick an arc.");
        }
        break;
      }
      case "dimdia": {
        const di = idx ? M.pickEntity(idx, ents, wp.x, wp.y, 10 / view.scale, visible) : -1;
        if (di >= 0) {
          const e = ents[di];
          if (e.type === "CIRCLE" || e.type === "ARC") {
            const len = Math.hypot(wp.x - e.center.x, wp.y - e.center.y) || 1;
            const edge = { x: e.center.x + (e.radius * (wp.x - e.center.x)) / len, y: e.center.y + (e.radius * (wp.y - e.center.y)) / len };
            // Committed associative diameter dimension through the centre.
            const entities = createDimEntities({ first: e.center, second: edge, placement: edge, mode: "diameter" });
            if (entities.length) {
              addEntities(entities);
              const rec = dimRecords.get(entities[0].meta?.dimId ?? "");
              const label = rec ? dimReportLabel(rec, currentDimStyle()) : "";
              results.push(`Diameter: ${label}`);
              showMeas();
              logCmd(`DIMDIAMETER: ${label} placed [${currentDimStyle().name}].`);
            } else logCmd("DIMDIAMETER: could not place the dimension.");
          } else logCmd("DIMDIAMETER: pick a circle or arc.");
        }
        break;
      }
      case "arpath": {
        // ARRAYPATH: pick the path entity, then place copies of the selection
        // along it at equal parameter intervals.
        const pi = idx ? M.pickEntity(idx, ents, wp.x, wp.y, 10 / view.scale, visible) : -1;
        if (pi >= 0) {
          const path = ents[pi];
          if (path.type === "LINE" || path.type === "LWPOLYLINE" || path.type === "ARC" || path.type === "CIRCLE") {
            const items = [...sel].map((i) => ents[i]).filter((e): e is DxfEntity => !!e);
            if (!items.length) {
              logCmd("ARRAYPATH: select the objects to array first, then run ARRAYPATH and pick the path.");
            } else {
              void promptLine("Path Array — Items", "Number of items placed along the path (2–500)", "6").then((countText) => {
                if (countText == null) return;
                const count = Number(countText.trim());
                if (!Number.isInteger(count) || count < 2 || count > 500) {
                  logCmd("ARRAYPATH: item count must be an integer from 2 to 500.");
                  return;
                }
                return promptLine("Path Array — Align Items", "Align each copy to the path tangent? (Yes/No)", "Yes").then((alignText) => {
                  if (alignText == null) return;
                  if (!/^(y|yes|n|no|true|false|1|0)$/i.test(alignText.trim())) {
                    logCmd("ARRAYPATH: answer Yes or No for Align Items.");
                    return;
                  }
                  const align = /^(y|yes|true|1)$/i.test(alignText.trim());
                  try {
                    const copies = X.pathArrayEnts(items, path, count, align);
                    addEntities(copies);
                    logCmd(`ARRAYPATH: ${copies.length} copies placed along the ${path.type.toLowerCase()} path${align ? ", aligned to the tangent" : ""}.`);
                  } catch (err) {
                    logCmd(`ARRAYPATH: ${(err as Error).message}`);
                  }
                  setTool("select");
                });
              }).catch(() => {});
            }
          } else logCmd("ARRAYPATH: the path must be a LINE, polyline, ARC or CIRCLE.");
        }
        break;
      }
      case "dimcenter": {
        const ci = idx ? M.pickEntity(idx, ents, wp.x, wp.y, 10 / view.scale, visible) : -1;
        if (ci >= 0) {
          const e = ents[ci];
          if (e.type === "CIRCLE" || e.type === "ARC") {
            // Committed centre mark: a real, selectable, undoable dimension group.
            const entities = createDimEntities({ first: e.center, second: e.center, placement: e.center, mode: "center" });
            if (entities.length) {
              addEntities(entities);
              logCmd(`DIMCENTER: centre mark placed on the ${e.type === "CIRCLE" ? "circle" : "arc"}.`);
            } else logCmd("DIMCENTER: could not place the centre mark.");
          } else logCmd("DIMCENTER: pick a circle or arc.");
        }
        break;
      }
      case "dimcont": {
        // AutoCAD-style chaining: the chain start is the previous dimension's
        // second endpoint — one click places the next continued dimension.
        const prev = lastLinearRecord;
        if (!prev || (prev.mode !== "linear" && prev.mode !== "aligned")) {
          logCmd("DIMCONTINUE: place a DIMLINEAR/DIMALIGNED dimension first, then click each chain point.");
          setTool("select");
          break;
        }
        const style = currentDimStyle();
        const rec = DIM.continuedDimRecord(prev, `dim-${Date.now().toString(36)}-${++dimSeq}`, p, style.name, currentLayer);
        const entities = commitDimRecord(rec);
        if (entities.length) {
          addEntities(entities);
          lastLinearRecord = rec;
          const label = dimReportLabel(rec, style);
          results.push(`Continued dimension: ${label}`);
          showMeas();
          logCmd(`DIMCONTINUE: ${label}. Click the next chain point, or press Esc to end.`);
        } else logCmd("DIMCONTINUE: the chain point must differ from the previous endpoint.");
        break;
      }
      case "dimbase": {
        // AutoCAD-style baseline: every click dimensions from the root origin,
        // staggered outward so successive baseline dims do not overlap.
        const root = lastLinearRecord;
        if (!root || (root.mode !== "linear" && root.mode !== "aligned")) {
          logCmd("DIMBASELINE: place a DIMLINEAR/DIMALIGNED dimension first, then click each baseline point.");
          setTool("select");
          break;
        }
        const prev = lastBaselineRecord ?? root;
        // 2D-30: the spacing derives from the arrow size, so it uses the
        // annotation-scaled style — at a larger scale the staggered
        // baseline rows clear the larger rendered text.
        const style = annoScaledStyle(currentDimStyle());
        const spacing = Math.max(style.textHeight * 2.2, (style.arrowSize > 0 ? style.arrowSize : style.textHeight * 2.5) * 1.6);
        const rec = DIM.baselineDimRecord(root, prev, `dim-${Date.now().toString(36)}-${++dimSeq}`, p, style.name, currentLayer, spacing);
        const entities = commitDimRecord(rec);
        if (entities.length) {
          addEntities(entities);
          lastBaselineRecord = rec;
          const label = dimReportLabel(rec, style);
          results.push(`Baseline dimension: ${label}`);
          showMeas();
          logCmd(`DIMBASELINE: ${label}. Click the next baseline point, or press Esc to end.`);
        } else logCmd("DIMBASELINE: the baseline point must differ from the origin.");
        break;
      }
      case "explode": {
        explodeSelection();
        setTool("select");
        break;
      }
      case "table": {
        pts.push(p);
        if (pts.length === 2) {
          const [t1, t2] = pts;
          try {
            // 2D-7: one editable TABLE entity (rows/columns/cells), not the
            // loose LINE + TEXT grid this used to emit — the grid and the
            // cell labels are the table's own data now.
            const table = createTable({
              layer: currentLayer,
              position: t1,
              size: { x: t2.x - t1.x, y: t2.y - t1.y },
              rows: tableDims.rows,
              cols: tableDims.cols,
            });
            addEntities([table]);
            logCmd(`Table added: ${tableDims.rows} rows × ${tableDims.cols} columns (TABLE <rows> <cols> to change). Double-click a cell to edit it.`);
          } catch (err) {
            logCmd(`TABLE: ${err instanceof Error ? err.message : String(err)}`);
          }
          pts = [];
        }
        break;
      }
      default:
        break;
    }
    // A one-shot override is consumed by the snap pick it restricted.
    // Object-pick tools never take a snap pick, so they never consume.
    if (snapPoint && !CAD_OBJECT_PICK_TOOLS.has(tool) && cadSnapOverride.consumeAfterSnap()) refreshSnapOverridePrompt();
    draw();
  });

  cv.addEventListener("pointermove", (ev) => {
    const { sp, wp } = rawPoint(ev);
    lastPointerScreen = sp;
    if (ptrs.has(ev.pointerId)) ptrs.set(ev.pointerId, sp);

    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch > 0 && d > 0) {
        view = M.zoomAt(view, (a.x + b.x) / 2, (a.y + b.y) / 2, d / pinch);
        draw();
      }
      pinch = d;
      return;
    }

    if (press && press.id === ev.pointerId) {
      if (press.band) {
        if (Math.hypot(sp.x - press.x, sp.y - press.y) > 4) {
          press.moved = true;
          rband = { a: { x: press.x, y: press.y }, b: sp };
          draw();
        }
        return;
      }
      // A11 LASSO: record the freehand path (one point per ~3 screen px).
      if (press.lasso) {
        if (Math.hypot(sp.x - press.x, sp.y - press.y) > 4) press.moved = true;
        const last = pts[pts.length - 1];
        if (last && Math.hypot(wp.x - last.x, wp.y - last.y) * view.scale > 3) {
          pts.push({ x: wp.x, y: wp.y });
          draw();
        }
        return;
      }
      if (!press.moved && Math.hypot(sp.x - press.x, sp.y - press.y) > 4) {
        press.moved = true;
        pushView();
        cv.style.cursor = "grabbing";
        dragging = { x: press.x, y: press.y, inViewport: pointInActiveViewport(press.x, press.y) };
      }
    }

    if (dragging) {
      // A8: a drag that started inside the active viewport pans the
      // viewport's model view instead of the sheet; a locked viewport refuses.
      if (dragging.inViewport && activeViewport !== null && layoutI >= 0 && doc?.layouts?.[layoutI]) {
        const vp = doc.layouts[layoutI].viewports[activeViewport];
        if (vp) {
          const next = Vp8.panViewportBy(vp, view.scale, sp.x - dragging.x, sp.y - dragging.y);
          if (next !== vp) {
            doc.layouts[layoutI].viewports[activeViewport] = next;
            markDirty();
          }
          dragging = { x: sp.x, y: sp.y, inViewport: true };
          draw();
          updateStatus(wp);
          return;
        }
      }
      view = M.panBy(view, sp.x - dragging.x, sp.y - dragging.y);
      dragging = { x: sp.x, y: sp.y };
      draw();
      updateStatus(wp);
      return;
    }

    if (dynStart) {
      // 120 px of drag is a factor of e; up zooms in, down zooms out.
      const f = Math.max(0.05, Math.min(40, Math.exp((dynStart.y - sp.y) / 120)));
      view = { ...view, scale: dynStart.scale * f };
      draw();
      updateStatus();
      return;
    }
    if (winStart) {
      winNow = sp;
      draw();
      return;
    }

    hover = snapped(wp);
    let cur = hover ? { x: hover.x, y: hover.y } : wp;
    const anchor = pts.length >= 1 ? pts[pts.length - 1] : mod?.base && mod.stage === "second" ? mod.base : null;
    cur = constrainInputPoint(cur, anchor, !!hover);
    cursor = cur;
    if (mod) updateModGhost(cur);
    // Grip drag: live update of the dragged object (committed with undo on release).
    if (gripDrag) {
      const e = ents[gripDrag.i];
      // 2D-12: while the reference point is awaited there is nothing to
      // preview — the entity stays at its pre-drag geometry.
      if (e && gripDrag.refStage !== "awaitRef") {
        let to: M.Pt = { x: cur.x, y: cur.y };
        // A11: Shift axis-lock applies to the point-driven modes (stretch /
        // move), like the old grip drag; rotate / scale / mirror read the
        // raw cursor so their angle / factor / mirror line stay true.
        if (ev.shiftKey && (gripDrag.mode === "stretch" || gripDrag.mode === "move")) {
          to = M.orthoConstrain(gripDrag.startW, to);
        }
        const res = Sel11.applyGripMode(
          gripDrag.orig,
          gripDrag.mode,
          gripDrag.baseW,
          gripDrag.refAngle === null ? null : { angleDeg: gripDrag.refAngle, dist: gripDrag.refDist ?? 0 },
          to,
          gripDrag.gi,
          4 / view.scale,
          gripDrag.refPt,
        );
        if (res) {
          ents[gripDrag.i] = res.entity;
          gripDrag.refAngle = res.ref ? res.ref.angleDeg : null;
          gripDrag.refDist = res.ref ? res.ref.dist : null;
          gripDrag.moved = true;
        }
      }
      draw();
      return;
    }
    // A9: dynamic-block parameter grip drag — the value follows the cursor
    // (linear: projection on the axis; rotation: angle about the base).
    if (dynDrag) {
      const dg = dynDrag.grip;
      let bp: M.Pt = { x: cur.x, y: cur.y };
      if (dg.scope === "instance") {
        const ins = ents[dg.i] as DxfInsert | undefined;
        const def = ins ? Dyn9.findDynBlockDef(doc?.blocks, ins.name) : undefined;
        if (def && ins) {
          bp = Dyn9.dynWorldToBlockPoint(ins, def.base, cur);
          // A9: undo the OTHER parameters' actions first, so the dragged
          // value is read in the grip's own (untransformed) space.
          const set = dynParamStore.get(ins.name);
          if (set) bp = Dyn9.dynPointInverseThroughParams(set.params, resolvedDynValues(set, ins.dynValues), bp, dg.param.id);
        }
      } else if (blockEdit) {
        const set = dynParamStore.get(blockEdit.session.name);
        if (set) bp = Dyn9.dynPointInverseThroughParams(set.params, resolvedDynValues(set, undefined), bp, dg.param.id);
      }
      const v = Dyn9.paramValueFromPoint(dg.param, bp);
      if (v !== null) {
        // Round to 2 decimals: the screen-calibrated readout cannot deliver more.
        const rounded = Math.round(v * 100) / 100;
        applyDynGripValue(dg, rounded);
        dynDrag.moved = true;
      }
      draw();
      return;
    }
    // LENGTHEN dynamic: stretch preview follows the cursor.
    if (pick && pick.kind === "lengthen" && pick.stage === "newend") {
      const e = ents[pick.obj];
      pick.ghost = e ? X.lengthenTo(e, pick.nearEnd, cur) : null;
    }
    // Grip hover highlight (unselected tool state only — cheap cap keeps it that way).
    gripHover = !mod && !pick && (tool === "select" || tool === "box") ? gripAt(sp) : null;
    // A9: dynamic-block parameter grip hover (same tools, no drag in progress).
    dynGripHover = !mod && !pick && !dynDrag && (tool === "select" || tool === "box") ? dynGripAt(sp) : null;
    updateStatus(cursor);
    draw();
  });

  /** Enter / right-click during a staged pick op: confirm stages, finish JOIN. */
  function confirmPickStep(): void {
    if (!pick) return;
    if ((pick.kind === "trim" || pick.kind === "extend") && pick.stage === "edges") {
      pick.stage = "targets";
      sel.clear();
      selected = -1;
      showProps();
      logCmd(pickPrompt());
      draw();
      return;
    }
    if (pick.kind === "join") {
      finishJoin();
      return;
    }
  }

  // Right-click = Enter (drawing workspace: confirm selection / accept defaults)
  cv.addEventListener("contextmenu", (ev) => {
    if (pick) { ev.preventDefault(); confirmPickStep(); return; }
    if (mod) { ev.preventDefault(); confirmModStep(); return; }
    if (tool === "offset" && offStage === "pickSide") {
      ev.preventDefault();
      offStage = "pickObj";
      offTarget = -1;
      sel.clear();
      selected = -1;
      showProps();
      logCmd("Select object to offset:");
      draw();
      return;
    }
    // A11: during a grip drag, right-click offers the grip modes instead
    // of the idle menu; during FENCE it finishes the fence (AutoCAD).
    if (gripDrag) { ev.preventDefault(); showGripModeMenu(ev); return; }
    // A9: a right-click mid-parameter-drag does nothing (no mode menu).
    if (dynDrag) { ev.preventDefault(); return; }
    if (tool === "fence") { ev.preventDefault(); finishFence(); return; }
    // In idle selection mode, right-click opens the complete CAD context menu.
    if (tool === "select") { showCadContextMenu(ev); return; }
    // A15: during a point-awaiting drafting tool, right-click offers the
    // one-shot snap overrides instead of cancelling. Pick/mod steps and
    // the offset pickSide step keep their confirm/cancel behaviour above.
    if (isCadOverrideToolActive()) { showCadSnapOverrideMenu(ev); return; }
    ev.preventDefault();
  });

  const endDrag = (ev: PointerEvent) => {
    ptrs.delete(ev.pointerId);
    if (ptrs.size < 2) pinch = 0;
    // 2D-12: releasing the pointer while a Reference pick is still
    // pending suspends the drag instead of committing or cancelling it
    // — the grip stays hot for the reference-point / new-point click.
    // Once the new-point click has applied the transform (moved), the
    // release commits through the normal path below.
    if (gripDrag && gripDrag.refStage !== "off" && !gripDrag.moved) {
      cv.style.cursor = "crosshair";
      draw();
      return;
    }
    // Grip drag release: commit as a single modify undo action (drawing workspace grip edit).
    if (gripDrag) {
      const after = ents[gripDrag.i];
      if (gripDrag.moved && after && after !== gripDrag.orig) {
        // 2D-33: re-check the lock at release. The start gate (gripAt →
        // pickable) only proves the layer was unlocked when the drag
        // began; the layer can be locked — or the entity hidden — while
        // the drag is in flight (gripDrag holds the index independently
        // of the selection, so pruneLockedFromSel does not stop it).
        // Aborting restores the pre-drag geometry and writes nothing to
        // the locked layer, instead of committing the edit.
        if (!pickable(after)) {
          ents[gripDrag.i] = gripDrag.orig;
          logCmd(
            `Grip edit aborted — the object${isLayerLocked(after.layer) ? `'s layer "${after.layer}" was locked` : " was hidden"} during the drag.`,
          );
        } else {
          const ext = withAssociativeDims([gripDrag.orig], [after]);
          for (let i = 0; i < ext.before.length; i++) replaceEntity(ext.before[i], ext.after[i]);
          pushUndoAct({ type: "modify", before: ext.before, after: ext.after });
          markDirty();
          redoStack.length = 0;
          const nb = M.entityBBox(after);
          if (nb) bounds = bounds ? M.unionBBox(bounds, nb) : nb;
          rebuildIndex();
          showProps();
          logCmd("Grip edit: object updated (Ctrl+Z to undo).");
        }
      } else {
        ents[gripDrag.i] = gripDrag.orig; // click without drag — nothing changed
      }
      gripDrag = null;
      cv.style.cursor = tool === "pan" ? "grab" : "crosshair";
      draw();
      return;
    }
    // A9: dynamic-block parameter grip release — commit as a single modify
    // undo action for instances; persist the new default for a session.
    if (dynDrag) {
      const dg = dynDrag.grip;
      if (dynDrag.moved) {
        if (dg.scope === "instance" && dynDrag.origIns) {
          const after = ents[dg.i] as DxfInsert | undefined;
          if (after && after !== dynDrag.origIns) {
            // 2D-33, same guard as the grip-drag release: the instance's
            // layer can be locked while the parameter drag is in flight.
            if (!pickable(after)) {
              ents[dg.i] = dynDrag.origIns;
              logCmd(`Dynamic block "${after.name}": drag aborted — the instance's layer "${after.layer}" was locked during the drag.`);
            } else {
              const ext = withAssociativeDims([dynDrag.origIns], [after]);
              for (let i = 0; i < ext.before.length; i++) replaceEntity(ext.before[i], ext.after[i]);
              pushUndoAct({ type: "modify", before: ext.before, after: ext.after });
              markDirty();
              redoStack.length = 0;
              rebuildIndex();
              showProps();
              const set = dynParamStore.get(after.name);
              const cur = set ? resolvedDynValues(set, after.dynValues)[dg.param.id] : undefined;
              logCmd(`Dynamic block "${after.name}": ${dg.param.name} = ${String(cur ?? "")} (Ctrl+Z to undo).`);
            }
          }
        } else if (dg.scope === "session" && blockEdit) {
          saveDynParamSet(blockEdit.session.name);
          const set = dynParamStore.get(blockEdit.session.name);
          const cur = set ? resolvedDynValues(set, undefined)[dg.param.id] : undefined;
          logCmd(`Dynamic block "${blockEdit.session.name}": ${dg.param.name} default = ${String(cur ?? "")} (instances update on close).`);
        }
      } else if (dg.scope === "instance" && dynDrag.origIns) {
        ents[dg.i] = dynDrag.origIns; // click without drag — nothing changed
      } else if (dg.scope === "session" && blockEdit) {
        const set = dynParamStore.get(blockEdit.session.name);
        if (set) {
          setDynDefault(set, dg.param.id, dynDrag.origValue);
          dynParamStore.set(set);
        }
      }
      dynDrag = null;
      cv.style.cursor = tool === "pan" ? "grab" : "crosshair";
      draw();
      return;
    }
    if (press && press.id === ev.pointerId) {
      // A11 LASSO: release finishes the loop; a cancelled pointer abandons it.
      if (press.lasso) {
        if (ev.type === "pointerup") finishLasso();
        else { pts = []; setTool("select"); draw(); }
      } else if (press.band && press.moved && rband && idx && ev.type === "pointerup") {
        // Screen X direction decides mode (drawing workspace): L→R window, R→L crossing
        // A typed W/C at the prompt decides the mode; a drag without one keeps
        // the direction rule (left to right is a window, right to left crossing).
        const isWindow = rband.b.x >= rband.a.x;
        const mode: "window" | "crossing" = selectBandMode ?? (isWindow ? "window" : "crossing");
        selectBandMode = null;
        const a = M.screenToWorld(view, rband.a.x, rband.a.y);
        const b = M.screenToWorld(view, rband.b.x, rband.b.y);
        const rect = M.rectOf(a, b);
        // Ignore tiny accidental drags (treat as click)
        const screenW = Math.abs(rband.b.x - rband.a.x);
        const screenH = Math.abs(rband.b.y - rband.a.y);
        if (screenW >= 4 || screenH >= 4) {
          // A band selection restarts any Ctrl+click cycle.
          cycleState = null;
          const ids = M.selectInRect(idx, ents, rect, mode, pickable);
          setSel(ids, !!press.add);
          logCmd(
            isWindow
              ? `Window selected ${ids.length} object(s) (fully inside)`
              : `Crossing selected ${ids.length} object(s) (any touch)`,
          );
        } else {
          const { wp, sp } = rawPoint(ev);
          if (press.cycle) handleCycleClick(sp, wp);
          else handleSelectionClick(sp, wp, !!press.add);
        }
      } else if (!press.moved && doc && ev.type === "pointerup") {
        const { wp, sp } = rawPoint(ev);
        if (press.cycle) handleCycleClick(sp, wp);
        else handleSelectionClick(sp, wp, !!press.add);
      }
      rband = null;
      draw();
      press = null;
      cv.style.cursor = tool === "pan" ? "grab" : "crosshair";
    }
    if (dragging) {
      dragging = null;
      cv.style.cursor = tool === "pan" ? "grab" : "crosshair";
    }
    if (dynStart) {
      dynStart = null;
      setTool("select");
      draw();
      updateStatus();
      const zoomBase = openFitBounds ?? bounds;
      const pct = zoomBase ? Math.round((view.scale / (M.fitView(zoomBase, view.w, view.h).scale || 1)) * 100) : null;
      logCmd(`Command: _ZOOM _DYNAMIC — the view resized by dragging${pct === null ? "" : `, now ${pct}%`}`);
      scheduleSessionSave();
      return;
    }
    if (winStart && winNow) {
      const a = winStart,
        b = winNow;
      winStart = winNow = null;
      if (Math.abs(a.x - b.x) > 6 && Math.abs(a.y - b.y) > 6) {
        pushView();
        view = M.zoomWindow(view, a, b);
      }
      // ZOOM W is a one-shot command (A13): after the window the tool
      // must return to select, or every later canvas click starts a new
      // zoom window instead of picking.
      setTool("select");
      draw();
    }
    try {
      cv.releasePointerCapture(ev.pointerId);
    } catch {
      /* noop */
    }
  };

  cv.addEventListener("pointerup", endDrag);
  cv.addEventListener("pointercancel", endDrag);

  cv.addEventListener("dblclick", (ev) => {
    if (tool === "fence") {
      pts.pop(); // the double-click's second point duplicates the last fence point
      finishFence();
      return;
    }
    if (tool === "poly" || tool === "area" || tool === "chain" || tool === "cloud" || tool === "spline" || tool === "wipeout") {
      pts.pop();
      finishMeasure();
      return;
    }
    // A9: double-click a block reference in model space to edit its
    // definition in place (BEDIT) — the reference's geometry is resolved
    // lazily, so saving the session updates every instance.
    if (tool === "select" && layoutI < 0 && !blockEdit) {
      const { wp } = rawPoint(ev);
      const i = idx ? M.pickEntity(idx, ents, wp.x, wp.y, 10 / view.scale, pickable) : -1;
      const e = i >= 0 ? ents[i] : undefined;
      if (e?.type === "TABLE") { editTableCell(i, wp); draw(); updateStatus(); return; }
      if (e?.type === "INSERT") { openBlockEdit(e.name); draw(); updateStatus(); return; }
    }
    // A8: double-click a viewport to work inside it (wheel / drag zoom and
    // pan the viewport's model view); double-click outside every viewport
    // to leave it. A locked viewport activates but refuses zoom / pan.
    if (tool === "select" && layoutI >= 0 && doc?.layouts?.[layoutI]) {
      const { wp } = rawPoint(ev);
      const vps = doc.layouts[layoutI].viewports;
      const i = Vp8.viewportAtSheetPoint(vps, { x: wp.x, y: wp.y });
      if (i >= 0) {
        activeViewport = i;
        const vp = vps[i];
        logCmd(
          vp.locked
            ? `Viewport #${i + 1} active (locked — zoom / pan inside it is ignored).`
            : `Viewport #${i + 1} active — wheel and drag zoom / pan inside it. Double-click outside to leave.`,
        );
      } else if (activeViewport !== null) {
        activeViewport = null;
        logCmd("Left the viewport — back to the sheet.");
      }
      draw();
      updateStatus();
    }
  });

  /** Is a screen point inside the active viewport's (clipped) sheet rect? */
  function pointInActiveViewport(sx: number, sy: number): boolean {
    if (activeViewport === null || layoutI < 0 || !doc?.layouts?.[layoutI]) return false;
    const vp = doc.layouts[layoutI].viewports[activeViewport];
    if (!vp) return false;
    const wp = M.screenToWorld(view, sx, sy);
    const r = Vp8.clipViewportRect(vp);
    return wp.x >= r.minX && wp.x <= r.maxX && wp.y >= r.minY && wp.y <= r.maxY;
  }

  cv.addEventListener("wheel", (ev) => {
    if (!doc) return;
    ev.preventDefault();
    const { sp } = rawPoint(ev);
    // A8: the wheel inside the active viewport zooms the viewport's model
    // view (its centre stays under the cursor); a locked viewport refuses.
    if (activeViewport !== null && layoutI >= 0 && doc.layouts?.[layoutI] && pointInActiveViewport(sp.x, sp.y)) {
      const vp = doc.layouts[layoutI].viewports[activeViewport];
      if (vp) {
        const factor = Math.exp(-Math.max(-300, Math.min(300, ev.deltaY * (ev.deltaMode === 1 ? 16 : 1))) * 0.0018);
        const ctr = M.worldToScreen(view, vp.center.x, vp.center.y);
        const next = Vp8.zoomViewportAt(vp, view.scale, { x: ctr.x, y: ctr.y }, sp, factor);
        if (next !== vp) {
          doc.layouts[layoutI].viewports[activeViewport] = next;
          markDirty();
        }
        draw();
        updateStatus();
        return;
      }
    }
    view = M.zoomAt(
      view,
      sp.x,
      sp.y,
      Math.exp(-Math.max(-300, Math.min(300, ev.deltaY * (ev.deltaMode === 1 ? 16 : 1))) * 0.0018),
    );
    draw();
    updateStatus();
  }, { passive: false });

  /**
   * Full session cancel (Esc): exit every tool/command, drop in-progress points,
   * clear selection and prompts — back to idle SELECT. One Esc is enough.
   */
  function resetDrawingSession(reason = "Esc"): void {
    try {
      closeDynamicCommand();
    } catch {
      /* */
    }
    try {
      closeOverlay();
    } catch {
      /* */
    }
    try {
      clearPickState();
    } catch {
      /* */
    }
    try {
      clearModState();
    } catch {
      /* */
    }
    matchSrc = null;
    circleMode = "center";
    acadPromptText = "";
    pendingNumeric = null;
    pendingYesNo = null;
    offStage = "dist";
    offTarget = -1;
    offPick = null;
    offsetEntity = -1;
    offDist = null;
    pts = [];
    selectPolyMode = null;
    // A8: Esc also leaves the active viewport and cancels a PLOT Window pick.
    activeViewport = null;
    plotWindowPick = false;
    plotWindowPts = [];
    winStart = winNow = null;
    rband = null;
    press = null;
    dragging = null;
    hover = null;
    cursor = null;
    modGhost = null;
    // Grip drag in progress: revert the in-place grip move.
    if (gripDrag) {
      ents[gripDrag.i] = gripDrag.orig;
      gripDrag = null;
    }
    gripHover = null;
    try {
      cmdAutoEl.style.display = "none";
    } catch {
      /* */
    }
    try {
      cmdInput.value = "";
    } catch {
      /* */
    }
    // Force SELECT via setTool so ribbon/tool buttons stay in sync
    try {
      setTool("select");
    } catch {
      tool = "select";
      try {
        tools.querySelectorAll<HTMLButtonElement>("[data-t]").forEach((b) =>
          b.classList.toggle("on", b.dataset.t === "select"),
        );
      } catch {
        /* */
      }
      cv.style.cursor = "crosshair";
    }
    // setTool may preserve selection for noun-verb; force clear
    setSel([]);
    selected = -1;
    logCmd(`${domT("*Cancel* — all tools and selection cleared")} (${reason})`);
    try {
      showProps();
    } catch {
      /* */
    }
    try {
      updateStatus();
    } catch {
      /* */
    }
    draw();
    try {
      cv.focus({ preventScroll: true });
    } catch {
      /* */
    }
  }

  function onEscape(): void {
    // One Esc cancels everything (circle, line, modify, selection, prompts…)
    resetDrawingSession("Esc");
  }

    // Keyboard Shortcuts (drawing workspace Standard: F3, F7, F8, F12, Ctrl+Z, Ctrl+Y, Space/Enter)
  // Printable keys open the in-canvas command prompt from ANYWHERE on screen while this
  // drawing is the active CAD tab (drawing workspace behaviour — not limited to the command line).
  let screenTypeActive = false;

  function isUiTextField(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el) return false;
    if (dynCommandInput && el === dynCommandInput) return true;
    const tag = el.tagName?.toLowerCase();
    if (tag === "textarea" || tag === "select") return true;
    if (tag === "input") {
      const type = ((el as HTMLInputElement).type || "text").toLowerCase();
      if (type === "button" || type === "checkbox" || type === "radio" || type === "range" || type === "file") return false;
      return true;
    }
    if (el.isContentEditable) return true;
    if (el.closest?.("#obs-cad-alias-editor, #obs-shortcut-editor, .obs-form-modal-overlay")) return true;
    return false;
  }

  const onAnywhereCommandType = (ev: KeyboardEvent): void => {
    if (!screenTypeActive) return;
    if (!page.isConnected || page.style.display === "none") return;
    if (!shell || shell.style.display === "none") return;
    if (selectionCycleEl) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.repeat) return;
    if (ev.key.length !== 1) return;
    // Letters, digits, and common drawing workspace punctuation for command entry
    if (!/^[a-zA-Z0-9._+-]$/.test(ev.key)) return;
    if (isUiTextField(ev.target)) return;
    if (dynCommandEl && dynCommandInput && document.activeElement === dynCommandInput) return;
    // One-shot snap overrides (A15): two-letter keys while a drafting
    // tool is active. Mirrors the plan-view G14 handler: the first "s"
    // is buffered (800 ms); a lone "s" opens the command line with "s"
    // exactly as the unmodified handler would have, and a non-override
    // pair opens it with both letters. SC resolves to snap-centre here
    // — the SCALE command alias and the G8 gizmo scale never see the
    // pair while a CAD tool is active; with no tool active SC falls
    // through below to the command line as SCALE.
    if (/^[a-zA-Z]$/.test(ev.key) && isCadOverrideToolActive()) {
      const k = ev.key.toLowerCase();
      if (cadOverrideKeyFirst === null) {
        if (isCadOverrideFirstKey(k)) {
          cadOverrideKeyFirst = k;
          if (cadOverrideKeyTimer != null) window.clearTimeout(cadOverrideKeyTimer);
          cadOverrideKeyTimer = window.setTimeout(() => {
            cadOverrideKeyFirst = null;
            cadOverrideKeyTimer = null;
            if (screenTypeActive && page.isConnected) openDynamicCommand("s");
          }, 800);
          ev.preventDefault();
          ev.stopImmediatePropagation();
          return;
        }
      } else {
        const first = cadOverrideKeyFirst;
        clearCadOverrideKeyBuffer();
        const kind = resolveCadOverrideKeys(first, k, true);
        if (kind) {
          armCadSnapOverride(kind);
          ev.preventDefault();
          ev.stopImmediatePropagation();
          return;
        }
        // Not an override pair: open the command line with both letters,
        // exactly as the unmodified handler would have opened it with
        // the first (so "sl" still reaches the command line).
        openDynamicCommand(first + k);
        ev.preventDefault();
        ev.stopImmediatePropagation();
        return;
      }
    }
    // A buffered first "s" must not be lost — or worse, replayed by its
    // 800 ms timer over what the user typed next. A digit or punctuation
    // after "s" opens the command line with both characters ("s5"),
    // exactly like a non-override second letter opens it with both.
    // (openDynamicCommand overwrites the input value on every call, so
    // leaving the timer armed here would clobber the digit.)
    const pendingFirst = cadOverrideKeyFirst;
    clearCadOverrideKeyBuffer();
    ev.preventDefault();
    ev.stopImmediatePropagation();
    openDynamicCommand(pendingFirst ? pendingFirst + ev.key : ev.key);
  };
  window.addEventListener("keydown", onAnywhereCommandType, true);
  const stageEl = root.querySelector<HTMLElement>("[data-r=stage]");
  stageEl?.addEventListener("pointerdown", () => {
    try { cv.focus({ preventScroll: true }); } catch { /* */ }
  });


  cv.addEventListener("keydown", (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.key.length !== 1) return;
    if (!/^[a-zA-Z0-9._+-]$/.test(ev.key)) return;
    if (dynCommandEl && document.activeElement === dynCommandInput) return;
    if (isUiTextField(ev.target) && ev.target !== cv) return;
    ev.preventDefault();
    openDynamicCommand(ev.key);
  });

  function repeatLastCommand(): void {
    const last = cmdHistory.length ? cmdHistory[cmdHistory.length - 1] : "";
    if (!last || !String(last).trim()) {
      logCmd("Nothing to repeat.");
      return;
    }
    logCmd(`Repeat: ${last}`);
    executeDrawingCommand(last);
  }

  /** Undo / Redo / Esc / Delete / Ctrl+C·Shift+C copy / Ctrl+X cut / Ctrl+V·Shift+V paste / Ctrl+Alt+V paste-orig / Space·Enter repeat — work anywhere while this drawing is active. */
  const onCadEditorHotkeys = (ev: KeyboardEvent): void => {
    if (!screenTypeActive) return;
    if (!page.isConnected || page.style.display === "none") return;
    if (!shell || shell.style.display === "none") return;
    if (selectionCycleEl) {
      const buttons = [...selectionCycleEl.querySelectorAll<HTMLButtonElement>("button")];
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopImmediatePropagation(); closeSelectionCycle(); return; }
      if (/^[1-9]$/.test(ev.key)) { ev.preventDefault(); ev.stopImmediatePropagation(); buttons[Number(ev.key) - 1]?.click(); return; }
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault(); ev.stopImmediatePropagation();
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = (current + (ev.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus(); return;
      }
      if (ev.key === "Enter") { ev.preventDefault(); ev.stopImmediatePropagation(); (document.activeElement as HTMLButtonElement)?.click?.(); return; }
      ev.preventDefault(); ev.stopImmediatePropagation(); return;
    }
    if (isUiTextField(ev.target) && ev.target !== cv) {
      // Allow Esc to still cancel CAD tools even from non-command inputs in the shell
      if (ev.key !== "Escape") return;
    }
    // Let the dynamic command prompt handle its own Enter/Esc
    if (dynCommandEl && dynCommandInput && document.activeElement === dynCommandInput) {
      return;
    }

    const modKey = ev.ctrlKey || ev.metaKey;
    const key = ev.key;
    const lower = key.length === 1 ? key.toLowerCase() : key;
    // Layout-proof shortcut key: with non-Latin OS keyboard layouts (Arabic,
    // Cyrillic, …) Ctrl+Shift+C reports a non-Latin ev.key, so every letter
    // shortcut would silently die. Fall back to the physical key position
    // (ev.code, QWERTY reference) — matching native CAD on every layout.
    const physKey = typeof ev.code === "string" && ev.code.startsWith("Key") ? ev.code.slice(3).toLowerCase() : "";
    const hotKey = lower >= "a" && lower <= "z" ? lower : physKey;

    // Escape is handled by onCadEscCapture (drawing view + stage + window)

    if (key === "F3") {
      ev.preventDefault();
      snapOn = !snapOn;
      tools.querySelector("[data-a=snap]")?.classList.toggle("on", snapOn);
      updateStatus();
      draw();
      logCmd(`OSNAP: <${snapOn ? "ON" : "OFF"}>`);
      return;
    }
    if (key === "F9") {
      ev.preventDefault();
      setGridSnap(!gridSnapOn);
      return;
    }
    if (key === "F7") {
      ev.preventDefault();
      showGrid = !showGrid;
      tools.querySelector("[data-a=grid]")?.classList.toggle("on", showGrid);
      updateStatus();
      draw();
      logCmd(`GRID: <${showGrid ? "ON" : "OFF"}>`);
      return;
    }
    if (key === "F6") {
      ev.preventDefault();
      ducsOn = !ducsOn;
      updateStatus();
      draw();
      logCmd(`DUCS: <${ducsOn ? "ON" : "OFF"}>`);
      return;
    }
    if (key === "F8") {
      ev.preventDefault();
      orthoOn = !orthoOn;
      tools.querySelector("[data-a=ortho]")?.classList.toggle("on", orthoOn);
      updateStatus();
      draw();
      logCmd(`ORTHOMODE: <${orthoOn ? "ON" : "OFF"}>`);
      return;
    }
    if (key === "F10") {
      ev.preventDefault();
      setPolarTracking(!polarOn);
      return;
    }
    if (key === "F12") {
      ev.preventDefault();
      dynOn = !dynOn;
      tools.querySelector("[data-a=dyn]")?.classList.toggle("on", dynOn);
      updateStatus();
      draw();
      logCmd(`DYNMODE: <${dynOn ? "ON" : "OFF"}>`);
      return;
    }

    if (key === "Delete" || key === "Backspace") {
      // Backspace only deletes selection when not typing a command (drawing workspace: Delete)
      if (key === "Backspace" && (pts.length || pick || mod)) return;
      if (!mod) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        eraseSelected();
      }
      return;
    }

    if (mod?.stage === "eraseAsk" && (lower === "y" || lower === "n")) {
      ev.preventDefault();
      const f = pendingYesNo;
      pendingYesNo = null;
      f?.(lower === "y");
      return;
    }

    // Ctrl/Cmd shortcuts
    if (modKey && hotKey === "w") {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      toggleSelectionCycling();
      return;
    }
    if (modKey && hotKey === "z" && !ev.shiftKey) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      undo();
      return;
    }
    if (modKey && (hotKey === "y" || (hotKey === "z" && ev.shiftKey))) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      redo();
      return;
    }
    if (modKey && hotKey === "c") {
      // Ctrl+C / Ctrl+Shift+C — Super Copy (COPYCLIP): snapshot selection + style deps
      ev.preventDefault();
      ev.stopImmediatePropagation();
      copySelection();
      return;
    }
    if (modKey && hotKey === "x") {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (copySelection()) eraseSelected();
      return;
    }
    if (modKey && hotKey === "v") {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      // Ctrl+V / Ctrl+Shift+V — PASTECLIP: clipboard ghosts on the cursor, click to place
      // Ctrl+Alt+V — PASTEORIG: verbatim paste at the source coordinates
      if (ev.altKey) pasteOrig();
      else pasteClip();
      return;
    }
    if (modKey && (key === "0" || ev.code === "Digit0")) {
      ev.preventDefault();
      toggleCleanScreen();
      return;
    }

    // Enter / Space: finish current op, end drawing command, or repeat last (drawing workspace)
    if (key === "Enter" || key === " ") {
      // A11: Enter / Space during a grip drag cycles the grip mode.
      if (gripDrag) {
        ev.preventDefault();
        cycleGripMode();
        return;
      }
      if (pick) {
        ev.preventDefault();
        confirmPickStep();
        return;
      }
      if (mod) {
        ev.preventDefault();
        confirmModStep();
        return;
      }
      // A11: Enter finishes the fence and selects what it crossed.
      if (tool === "fence") {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        finishFence();
        return;
      }
      if (tool === "offset") {
        ev.preventDefault();
        return;
      }
      // LINE / PLINE: Enter ends the command (drawing workspace)
      if (tool === "line" || tool === "poly" || tool === "cloud" || tool === "spline" || tool === "wipeout") {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if ((tool === "poly" || tool === "cloud" || tool === "spline" || tool === "wipeout") && pts.length >= 2) {
          try { finishMeasure(); } catch { /* */ }
        }
        pts = [];
        setTool("select");
        logCmd("Command: *Complete*");
        return;
      }
      if (pts.length > 0 && (tool === "area" || tool === "chain")) {
        ev.preventDefault();
        finishMeasure();
        return;
      }
      // CIRCLE/ARC incomplete: Enter cancels like drawing workspace
      if (tool !== "select" && tool !== "pan") {
        ev.preventDefault();
        endCurrentCommand();
        return;
      }
      // Idle: Space / Enter repeats last command
      if (tool === "select" && !dynCommandEl) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        repeatLastCommand();
      }
    }
  };
  window.addEventListener("keydown", onCadEditorHotkeys, true);

  // Keep canvas-local hotkeys as a fallback when the canvas has focus
  cv.addEventListener("keydown", (ev) => {
    // Handled by window capture when active; this covers focus-only edge cases
    if (screenTypeActive) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      onEscape();
      return;
    }
    if (ev.key === "Delete") {
      if (!mod) eraseSelected();
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "z" && !ev.shiftKey) {
      ev.preventDefault();
      undo();
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && (ev.key.toLowerCase() === "y" || (ev.key.toLowerCase() === "z" && ev.shiftKey))) {
      ev.preventDefault();
      redo();
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && (ev.key.toLowerCase() === "c" || ev.code === "KeyC")) {
      ev.preventDefault();
      copySelection();
      return;
    }
  });

  function toggleCleanScreen(): void {
    cleanScreen = !cleanScreen;
    tools.style.display = cleanScreen ? "none" : "flex";
    tools2.style.display = cleanScreen ? "none" : "flex";
    root!.querySelector<HTMLElement>(".side")!.style.display = cleanScreen ? "none" : "flex";
    logCmd(`CleanScreen: <${cleanScreen ? "ON" : "OFF"}>`);
  }

  function setPolarTracking(enabled: boolean): void {
    polarOn = enabled;
    tools.querySelector("[data-a=polar]")?.classList.toggle("on", polarOn);
    updateStatus();
    draw();
    logCmd(`POLAR: <${polarOn ? "ON" : "OFF"}> · increment ${polarAngle}°`);
  }

  function setPolarAngle(value: number): boolean {
    if (!Number.isFinite(value) || value <= 0 || value > 180) return false;
    polarAngle = value;
    const select = tools.querySelector<HTMLSelectElement>("[data-a=polar-angle]");
    if (select) {
      if (![...select.options].some((option) => Number(option.value) === value)) {
        const option = document.createElement("option");
        option.value = String(value);
        option.textContent = `${value}°`;
        select.add(option);
      }
      select.value = String(value);
    }
    updateStatus();
    draw();
    logCmd(`POLARANG: ${value}°`);
    return true;
  }

  /** Grid snap master (F9 / SNAP / SNAPMODE / status-bar SNAP). Toggles the grid-snap state only — the OSNAP master (`snapOn`) is untouched. */
  function setGridSnap(on: boolean): void {
    gridSnapOn = on;
    updateStatus();
    draw();
    logCmd(`SNAPMODE: <${gridSnapOn ? "ON" : "OFF"}>`);
  }

  function setQuickMeasure(enabled: boolean): void {
    quick = enabled;
    tools.querySelector("[data-a=quick]")?.classList.toggle("on", quick);
    updateStatus();
    draw();
    logCmd(`QMEASURE: <${quick ? "ON" : "OFF"}>`);
  }

  function quickMeasureText(point?: M.Pt | null): string {
    if (!quick) return "";
    if (!point || !idx || !doc) return "Move over an object";
    const hit = M.pickEntity(idx, ents, point.x, point.y, 10 / view.scale, visible);
    if (hit < 0) return "No object";
    const entity = ents[hit];
    const metrics = M.entityMetrics(entity);
    const unit = M.unitLabel(doc.units, du);
    const factor = M.convertLength(scaleCal, doc.units, du);
    const parts: string[] = [entity.type];
    if (metrics.length != null) parts.push(`L ${fmt(metrics.length * factor)} ${unit}`);
    if (metrics.area != null) parts.push(`A ${fmt(metrics.area * factor * factor)} ${unit}²`);
    if (metrics.radius != null) parts.push(`R ${fmt(metrics.radius * factor)} ${unit}`);
    if (metrics.diameter != null) parts.push(`D ${fmt(metrics.diameter * factor)} ${unit}`);
    if (metrics.angle != null) parts.push(`∠ ${fmt(metrics.angle)}°`);
    return parts.join(" · ");
  }

  /* ── Status Bar Update ── */
  /** 2D-32: refresh only the selection-count text in the status bar.
   * The count used to render only inside updateStatus()'s full innerHTML
   * rebuild, so it went stale after every selection change until some
   * other path re-rendered the bar (pointer moves take the coords-only
   * early return and never touch it). Every selection-mutating path
   * funnels through showProps(), so that is where the refresh lives —
   * plus the two paths that mutate `sel` without showProps()
   * (deleteLayerByName, pruneLockedFromSel). Null-guarded: the span
   * only exists after updateStatus()'s first full render. */
  function refreshSelCount(): void {
    const el = statusEl.querySelector<HTMLElement>("[data-s=selcount]");
    if (el) el.textContent = sel.size ? sel.size + " selected" : "";
  }

  function updateStatus(p?: M.Pt) {
    const c = p ?? cursor;
    // 100% is the working view of the drawing, not a fit of the content box.
    // contentBounds is the union of everything drawn, which a georeferenced
    // file can widen by millions of units of junk: measured against that, an
    // ordinary view of the corridor reads 250,737% and the number means
    // nothing. The working fit (openFitBounds) is what the eye compares to.
    const zoomBase = openFitBounds ?? bounds;
    const zoomPct = doc && zoomBase ? Math.round((view.scale / M.fitView(zoomBase, view.w, view.h).scale) * 100) : 100;
    const unit = doc ? M.unitLabel(doc.units, du) : "-";
    let xy = "0.0000, 0.0000, 0.0000";

    if (c && doc) {
      // Report the point in the drawing's own UCS when the file stores one:
      // geometry stays in world coordinates, the readout follows the UCS the
      // way the native app's coordinate display does.
      const inUcs = docUcs ? M.worldToUcs({ x: c.x, y: c.y }, docUcs) : c;
      const px = inUcs.x, py = inUcs.y;
      const ax = M.convertLength(px * scaleCal, doc.units, du);
      const ay = M.convertLength(py * scaleCal, doc.units, du);
      xy = `${ax.toFixed(coordDigits)}, ${ay.toFixed(coordDigits)}, 0.0000`;
    }

    // Pointer movement can fire hundreds of times per second. Update only the
    // coordinate text instead of rebuilding the complete status bar and
    // reattaching every button handler on each cursor sample.
    if (p) {
      const coords = statusEl.querySelector<HTMLElement>("[data-s=coords]");
      if (coords) {
        coords.textContent = xy;
        const quickReadout = statusEl.querySelector<HTMLElement>("[data-s=quick-readout]");
        if (quickReadout) {
          quickReadout.textContent = quickMeasureText(p);
          quickReadout.style.display = quick ? "inline-flex" : "none";
        }
        return;
      }
    }

    const promptBit = acadPromptText
      ? `<span style="color:#fbbf24;font-weight:600;max-width:42%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(acadPromptText)}">${escapeHtml(acadPromptText)}</span><span class="sep"></span>`
      : "";
    statusEl.innerHTML = `
      ${promptBit}
      <span style="color:#f8fafc;font-weight:600" data-s="coords">${xy}</span>
      <span class="sep"></span>
      <button class="obs-status-btn active" data-s="space" title="Toggle model/paper space">${layoutI >= 0 ? "PAPER" : "MODEL"}</button>
      <button class="obs-status-btn ${showGrid ? "active" : ""}" data-s="grid" title="Grid (F7)">GRID</button>
      <button class="obs-status-btn ${gridSnapOn ? "active" : ""}" data-s="gridsnap" title="Snap to grid (F9)">SNAP</button>
      <button class="obs-status-btn ${snapOn ? "active" : ""}" data-s="snap" title="Object Snap (F3)">OSNAP</button>
      <button class="obs-status-btn ${orthoOn ? "active" : ""}" data-s="ortho" title="Ortho (F8)">ORTHO</button>
      <button class="obs-status-btn ${polarOn ? "active" : ""}" data-s="polar" title="Polar Tracking (F10)">POLAR</button>
      <button class="obs-status-btn ${ucsActive ? "active" : ""}" data-s="ucsview" title="UCS display — ON applies the drawing's saved view rotation (like AutoCAD); OFF shows raw world coordinates">UCS</button>
      <button class="obs-status-btn ${ducsOn ? "active" : ""}" data-s="ducs" title="Dynamic UCS (F6)">DUCS</button>
      <button class="obs-status-btn ${otrackOn ? "active" : ""}" data-s="otrack" title="Reference line tracking (axis guides while drawing)">OTRACK</button>
      <button class="obs-status-btn ${dynOn ? "active" : ""}" data-s="dyn" title="Dynamic Input (F12)">DYN</button>
      <button class="obs-status-btn ${lwtOn ? "active" : ""}" data-s="lwt" title="Lineweight display (LWDISPLAY)">LWT</button>
      <button class="obs-status-btn" data-s="lwsettings" style="white-space:nowrap" title="Lineweight Settings (LWEIGHT) - CELWEIGHT, LWDISPLAY, LWDEFAULT, LWUNITS">LW ⚙</button>
      <button class="obs-status-btn" data-s="anno" title="Annotation scale (CANNOSCALE) — text, leaders and dimension arrowheads render at this scale; click to cycle 1:1 → 1:2 → 1:5 → 1:10 → 1:20 → 1:50 → 1:100">${Ann.formatAnnoScale(annoScale)}</button>
      <button class="obs-status-btn ${quick ? "active" : ""}" data-s="quick" title="Quick Measure">QUICK</button>
      <span data-s="quick-readout" style="display:${quick ? "inline-flex" : "none"};max-width:360px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#a7f3d0;font-size:10px">${escapeHtml(quickMeasureText(c))}</span>
      <span class="sep"></span>
      <span>${escapeHtml(unit)} · ${zoomPct}%</span>
      ${activeViewport !== null && layoutI >= 0 ? `<span class="sep"></span><span data-s="viewport" style="color:#38bdf8;font-weight:600" title="Double-click outside a viewport to leave it">Viewport #${activeViewport + 1} active</span>` : ""}
      <span style="flex:1"></span>
      <span data-s="selcount">${sel.size ? sel.size + " selected" : ""}</span>
    `;

    // Status tray button click listeners
    // UCS display: delegated — updateStatus() re-renders the tray innerHTML,
    // so per-button listeners do not survive re-renders.
    statusEl.addEventListener("click", (ev) => {
      const t = ev.target as HTMLElement | null;
      if (t?.closest("[data-s=ucsview]")) setUcs(!ucsActive);
    });
    tools.querySelector('[data-a=ucsview]')?.classList.toggle("on", ucsActive);
    statusEl.querySelector("[data-s=space]")?.addEventListener("click", () => {
      toggleSpace();
    });
    statusEl.querySelector("[data-s=grid]")?.addEventListener("click", () => {
      showGrid = !showGrid;
      updateStatus();
      draw();
    });
    statusEl.querySelector("[data-s=gridsnap]")?.addEventListener("click", () => {
      setGridSnap(!gridSnapOn);
    });
    statusEl.querySelector("[data-s=snap]")?.addEventListener("click", () => {
      snapOn = !snapOn;
      updateStatus();
      draw();
    });
    statusEl.querySelector("[data-s=ortho]")?.addEventListener("click", () => {
      orthoOn = !orthoOn;
      updateStatus();
      draw();
    });
    statusEl.querySelector("[data-s=polar]")?.addEventListener("click", () => setPolarTracking(!polarOn));
    statusEl.querySelector("[data-s=otrack]")?.addEventListener("click", () => {
      otrackOn = !otrackOn;
      logCmd(`OTRACK: <${otrackOn ? "ON" : "OFF"}> · reference lines while drawing`);
      updateStatus();
      draw();
    });
    statusEl.querySelector("[data-s=ducs]")?.addEventListener("click", () => {
      ducsOn = !ducsOn;
      logCmd(`DUCS: <${ducsOn ? "ON" : "OFF"}>`);
      updateStatus();
      draw();
    });
    statusEl.querySelector("[data-s=quick]")?.addEventListener("click", () => setQuickMeasure(!quick));
    statusEl.querySelector("[data-s=dyn]")?.addEventListener("click", () => {
      dynOn = !dynOn;
      updateStatus();
      draw();
    });
    statusEl.querySelector("[data-s=lwt]")?.addEventListener("click", () => {
      lwtOn = !lwtOn;
      updateStatus();
      draw();
    });
    statusEl.querySelector("[data-s=lwsettings]")?.addEventListener("click", () => openLineweightDialog(styleApi));
    // 2D-30: per-button listener (fresh element each re-render, like the
    // other aid buttons — NOT the delegated statusEl listener, which
    // re-attaches on every updateStatus and would advance the cycle once
    // per accumulated listener instead of once per click).
    statusEl.querySelector("[data-s=anno]")?.addEventListener("click", () => {
      setAnnoScale(Ann.nextAnnoScale(annoScale));
    });

    // 2D-2: publish the live aid state to the shared module so the
    // main-shell status bar (and any other reader) sees the same flags
    // the viewer toggles switch. applyDraftingAids diffs and only
    // notifies on a real change, so publishing here can never echo-loop
    // with the subscriber below.
    Aids.applyDraftingAids({
      grid: showGrid,
      snap: gridSnapOn,
      osnap: snapOn,
      ortho: orthoOn,
      polar: polarOn,
      otrack: otrackOn,
      dyn: dynOn,
      lwt: lwtOn,
      ducs: ducsOn,
    });
  }

  /* ── In-Canvas Navigation Bar & ViewCube Listeners ── */
  window.addEventListener("beforeunload", () => {
    try { captureDrawingSession(); } catch { /* */ }
  });
  root.querySelector("[data-r=vc-home]")?.addEventListener("click", homeView);
  root.querySelector("[data-r=vc-home-btn]")?.addEventListener("click", (e) => {
    e.stopPropagation();
    homeView();
  });
  root.querySelector("[data-r=vc-rot-ccw]")?.addEventListener("click", (e) => {
    e.stopPropagation();
    pushView();
    uprightRot = (uprightRot || 0) + 90;
    if (bounds) view = M.fitView(bounds, view.w, view.h, 0.06, uprightRot);
    draw();
    logCmd("ViewCube: Rotate 90° CCW");
  });
  root.querySelector("[data-r=vc-rot-cw]")?.addEventListener("click", (e) => {
    e.stopPropagation();
    pushView();
    uprightRot = (uprightRot || 0) - 90;
    if (bounds) view = M.fitView(bounds, view.w, view.h, 0.06, uprightRot);
    draw();
    logCmd("ViewCube: Rotate 90° CW");
  });
  root.querySelector("[data-r=vc-straighten]")?.addEventListener("click", (e) => {
    e.stopPropagation();
    straightenDrawing();
  });

  root.querySelector("[data-r=nav-pan]")?.addEventListener("click", () => setTool("pan"));
  root.querySelector("[data-r=nav-ext]")?.addEventListener("click", zoomExtents);
  root.querySelector("[data-r=nav-win]")?.addEventListener("click", () => setTool("zoomwin"));
  root.querySelector("[data-r=nav-prev]")?.addEventListener("click", () => {
    const v = history.pop();
    if (v) {
      view = { ...v, w: view.w, h: view.h };
      draw();
    }
  });
  root.querySelector("[data-r=nav-full]")?.addEventListener("click", () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void root!.requestFullscreen?.();
  });

  root.querySelector("[data-r=open-layer-mgr]")?.addEventListener("click", openLayerPropertiesManager);


  // 3DORBIT: drag rolls view.rot (inspection before PLAN)
  {
    let orbitDrag: { x: number; y: number; rot0: number } | null = null;
    cv.addEventListener("pointerdown", (ev) => {
      if (!orbitMode) return;
      if (ev.button !== 0 && ev.button !== 1) return;
      orbitDrag = { x: ev.clientX, y: ev.clientY, rot0: view.rot ?? uprightRot ?? 0 };
      try { cv.setPointerCapture(ev.pointerId); } catch { /* */ }
      ev.preventDefault();
      ev.stopPropagation();
    }, true);
    cv.addEventListener("pointermove", (ev) => {
      if (!orbitDrag || !orbitMode) return;
      const dx = ev.clientX - orbitDrag.x;
      const next = orbitDrag.rot0 + dx * 0.25;
      uprightRot = next;
      if (bounds) view = M.fitView(bounds, view.w, view.h, 0.06, uprightRot);
      draw();
      ev.preventDefault();
    }, true);
    cv.addEventListener("pointerup", () => { orbitDrag = null; }, true);
  }

  /* ── drawing workspace Command Line Execution & In-Canvas Dynamic Command Entry ── */
  const cmdInput = root.querySelector<HTMLInputElement>("[data-r=cmd]")!;
  let dynCommandEl: HTMLDivElement | null = null;
  let dynCommandInput: HTMLInputElement | null = null;
  let dynCommandHint: HTMLDivElement | null = null;

  function closeDynamicCommand(): void {
    dynCommandEl?.remove();
    dynCommandEl = null;
    dynCommandInput = null;
    dynCommandHint = null;
    cv.focus({ preventScroll: true });
  }

  function openDynamicCommand(initialText = ""): void {
    if (!dynCommandEl) {
      const stage = root.querySelector<HTMLElement>("[data-r=stage]");
      if (!stage) return;
      dynCommandEl = document.createElement("div");
      dynCommandEl.style.cssText = "position:absolute;z-index:15;display:flex;align-items:center;gap:7px;min-width:220px;max-width:min(420px,calc(100% - 24px));padding:7px 9px;background:rgba(15,23,42,.96);border:1px solid #38bdf8;border-radius:6px;box-shadow:0 8px 24px rgba(0,0,0,.45);font:12px/1.35 system-ui,sans-serif;color:#e2e8f0;pointer-events:auto";
      const prompt = document.createElement("span");
      prompt.textContent = "›";
      prompt.style.cssText = "color:#38bdf8;font-weight:700;font-size:16px";
      dynCommandInput = document.createElement("input");
      dynCommandInput.type = "text";
      dynCommandInput.autocomplete = "off";
      dynCommandInput.spellcheck = false;
      dynCommandInput.setAttribute("aria-label", "Drawing command or numeric input");
      dynCommandInput.placeholder = "Enter command…";
      dynCommandInput.style.cssText = "flex:1;min-width:0;background:transparent;border:0;outline:0;color:#f8fafc;font:12px Consolas,monospace";
      dynCommandHint = document.createElement("div");
      dynCommandHint.style.cssText = "position:absolute;left:28px;top:calc(100% + 4px);display:none;max-width:360px;padding:5px 8px;background:#111827;border:1px solid #334155;border-radius:4px;color:#94a3b8;font:11px/1.4 system-ui,sans-serif;white-space:normal;pointer-events:none";
      dynCommandEl.append(prompt, dynCommandInput, dynCommandHint);
      stage.appendChild(dynCommandEl);
      dynCommandInput.addEventListener("input", () => {
        const query = dynCommandInput?.value.trim().toUpperCase() ?? "";
        if (!dynCommandHint) return;
        if (!query) { dynCommandHint.style.display = "none"; return; }
        const matches = CAD_COMMANDS.filter((item) => cadCommandMatches(item, query)).slice(0, 4);
        dynCommandHint.textContent = matches.map((item) => `${item.name} (${cadAliasesOf(item).join(", ")})`).join("  ·  ");
        dynCommandHint.style.display = matches.length ? "block" : "none";
      });
      dynCommandInput.addEventListener("keydown", (event) => {
        if (!dynCommandInput) return;
        if (event.key === "Escape") {
          event.preventDefault();
          closeDynamicCommand();
          resetDrawingSession("Esc");
          return;
        }
        if (event.key === " " || event.code === "Space") {
          if (isExactCadCommandToken(dynCommandInput.value)) {
            event.preventDefault();
            const value = dynCommandInput.value;
            closeDynamicCommand();
            executeDrawingCommand(value);
          }
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          const value = dynCommandInput.value;
          closeDynamicCommand();
          executeDrawingCommand(value);
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          if (cmdHistoryIdx < 0) cmdHistoryIdx = cmdHistory.length;
          if (cmdHistoryIdx > 0) {
            cmdHistoryIdx--;
            dynCommandInput.value = cmdHistory[cmdHistoryIdx];
            dynCommandInput.dispatchEvent(new Event("input"));
            dynCommandInput.setSelectionRange(dynCommandInput.value.length, dynCommandInput.value.length);
          }
          return;
        }
        if (event.key === "ArrowDown") {
          event.preventDefault();
          if (cmdHistoryIdx < cmdHistory.length - 1) {
            cmdHistoryIdx++;
            dynCommandInput.value = cmdHistory[cmdHistoryIdx];
          } else {
            cmdHistoryIdx = cmdHistory.length;
            dynCommandInput.value = "";
          }
          dynCommandInput.dispatchEvent(new Event("input"));
          dynCommandInput.setSelectionRange(dynCommandInput.value.length, dynCommandInput.value.length);
          return;
        }
        if (event.key === "Tab") {
          const query = dynCommandInput.value.trim().toUpperCase();
          const match = CAD_COMMANDS.find((item) => cadCommandMatches(item, query));
          if (match) { event.preventDefault(); dynCommandInput.value = match.name; dynCommandInput.dispatchEvent(new Event("input")); }
          return;
        }
        if (event.key === "F3" || event.key === "F6" || event.key === "F7" || event.key === "F8" || event.key === "F9" || event.key === "F12") {
          event.preventDefault();
          const key = event.key;
          closeDynamicCommand();
          cv.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
        }
      });
    }
    const stage = root.querySelector<HTMLElement>("[data-r=stage]");
    if (stage && dynCommandEl) {
      const x = Math.max(8, Math.min(lastPointerScreen.x + 14, stage.clientWidth - Math.min(430, stage.clientWidth - 16)));
      const y = Math.max(8, Math.min(lastPointerScreen.y + 16, stage.clientHeight - 54));
      dynCommandEl.style.left = `${x}px`;
      dynCommandEl.style.top = `${y}px`;
    }
    if (dynCommandInput) {
      dynCommandInput.value = initialText;
      dynCommandInput.focus({ preventScroll: true });
      dynCommandInput.setSelectionRange(initialText.length, initialText.length);
      dynCommandInput.dispatchEvent(new Event("input"));
    }
  }


  function cadAliasesOf(c: CadCommandDef): string[] {
    return effectiveAliases(c.name, c.aliases);
  }
  function cadCommandMatches(c: CadCommandDef, query: string): boolean {
    const q = query.toUpperCase();
    if (c.name.startsWith(q)) return true;
    return cadAliasesOf(c).some((a) => a === q || a.startsWith(q));
  }

  /** Space executes only a complete command/alias, never a partial match or argument. */
  function isExactCadCommandToken(rawInput: string): boolean {
    const token = rawInput.trim();
    if (!token || token.includes(" ")) return false;
    const resolved = resolveCadToken(token, CAD_COMMANDS);
    return CAD_COMMANDS.some((command) => command.name === resolved);
  }

  /**
   * A command waiting for its option letter.
   *
   * ZOOM used to leave its prompt open with nothing listening: the next line
   * was resolved as a command of its own, and E is ERASE - so answering ZOOM's
   * prompt with E deleted objects ("ERASE - E - found"). While a prompt is
   * open the next line is that prompt's answer and is never dispatched.
   */
  let pendingOption: { cmd: string; accept: (option: string) => boolean } | null = null;

  /**
   * -DIMSTYLE typed in pieces: the arguments the open prompt still owes.
   * `null` means no prompt is open; an empty array means the prompt is open
   * with nothing typed yet (bare DIMSTYLE just opened the manager). Typing at
   * speed splits the documented one-line form, and the tail used to arrive as
   * an unknown command.
   */
  let pendingDimStyle: string[] | null = null;

  /**
   * The command a bare token just started, so the rest of the line typed after
   * the space is handed to it instead of being dispatched as a command of its
   * own. Space is Enter in AutoCAD, and `HATCH ANSI31 1 0` typed at speed used
   * to arrive as HATCH followed by an unknown "ANSI31 1 0".
   */
  let cmdTailOwner: string | null = null;

  /** ZOOM Dynamic: the drag's start, so the live scale is relative to it. */
  let dynStart: { y: number; scale: number } | null = null;

  /** Zoom about the view centre by a factor. */
  function zoomByFactor(factor: number): void {
    if (!Number.isFinite(factor) || factor <= 0) return;
    view = { ...view, scale: view.scale * factor };
    draw();
    updateStatus();
  }

  /**
   * Align the drawing to one side of the window the way ZOOM Left/Right/Mid/
   * Top/Bottom do. The reference is the view the drawing opened on, so a
   * georeferenced file's stray cluster cannot drag the alignment.
   */
  function zoomAlign(where: "left" | "right" | "mid" | "top" | "bottom"): void {
    const b = openFitBounds ?? bounds;
    if (!b) return;
    const halfW = view.w / (2 * view.scale), halfH = view.h / (2 * view.scale);
    let { cx, cy } = view;
    if (where === "left") cx = b.minX + halfW;
    else if (where === "right") cx = b.maxX - halfW;
    else if (where === "mid") { cx = (b.minX + b.maxX) / 2; cy = (b.minY + b.maxY) / 2; }
    else if (where === "top") cy = b.maxY - halfH;
    else cy = b.minY + halfH;
    view = { ...view, cx, cy };
    draw();
    updateStatus();
  }

  /**
   * Run one ZOOM option. Shared by the inline form (ZOOM E) and the prompt, so
   * both accept the same letters and neither can fall through to a command.
   */
  function runZoomOption(option: string): boolean {
    const what = cadZoomOption(option);
    if (what === "extents") { zoomExtents(); return true; }
    // ALL is the untrimmed box: everything drawn, outliers included.
    if (what === "all") { zoomAll(); return true; }
    if (what === "window") { setTool("zoomwin"); return true; }
    if (what === "previous") {
      const v = history.pop();
      if (v) { view = { ...v, w: view.w, h: view.h }; draw(); }
      return true;
    }
    if (what === "in") { zoomByFactor(2); return true; }
    if (what === "out") { zoomByFactor(0.5); return true; }
    if (what === "left" || what === "right" || what === "mid" || what === "top" || what === "bottom") {
      zoomAlign(what);
      return true;
    }
    // C / CENTER: put the view centre on a point. Click in the drawing, or type
    // the coordinates at the prompt (the tool's typed-point path handles x,y).
    if (what === "center") {
      logCmd("ZOOM Center: specify the centre point (click, or type x,y):", true);
      setTool("zoomcenter");
      return true;
    }
    // O / OBJECT: frame one object, picked with the same hit test the select
    // tool uses.
    if (what === "object") {
      // A selection made before the command is the object set, as in AutoCAD.
      if (idx && sel.size) { zoomToBox(M.bboxOfSet(idx, sel)); logCmd("Command: _ZOOM _OBJECT — framed the selected objects"); return true; }
      logCmd("ZOOM Object: select the object to frame:", true);
      setTool("zoomobject");
      return true;
    }
    // S / SCALE: a factor, or R for Reference (two lengths, AutoCAD's form).
    if (what === "scale") { askZoomScale(); return true; }
    // D / DYNAMIC: drag to resize the view live; release to accept.
    if (what === "dynamic") {
      logCmd("ZOOM Dynamic: drag up to zoom in, down to zoom out, release to accept:", true);
      setTool("zoomdynamic");
      return true;
    }
    const f = cadZoomScaleFactor(option);
    if (f !== null) { zoomByFactor(f); return true; }
    return false;
  }

  /**
   * ZOOM Scale, AutoCAD's form: a factor, or R for Reference followed by the
   * reference length and the new length (factor = new / reference).
   */
  function askZoomScale(): void {
    logCmd("ZOOM Scale: enter a scale factor, or R for Reference <1>:", true);
    pendingOption = {
      cmd: "ZOOM",
      accept: (opt: string) => {
        const f = cadZoomScaleFactor(opt);
        if (f !== null) { zoomByFactor(f); return true; }
        if (opt === "R" || opt === "REFERENCE") { askZoomScaleReference(); return true; }
        return false;
      },
    };
  }

  function askZoomScaleReference(): void {
    logCmd("ZOOM Scale Reference: reference length:", true);
    pendingOption = {
      cmd: "ZOOM",
      accept: (opt: string) => {
        const ref = cadZoomScaleFactor(opt);
        if (ref === null) return false;
        logCmd("ZOOM Scale Reference: new length:", true);
        pendingOption = {
          cmd: "ZOOM",
          accept: (opt2: string) => {
            const next = cadZoomScaleFactor(opt2);
            if (next === null || !(ref > 0)) return false;
            zoomByFactor(next / ref);
            return true;
          },
        };
        return true;
      },
    };
  }

  function executeDrawingCommand(rawInput: string): void {
    if (rawInput && !/^MULTIPLE\b/i.test(rawInput.trim())) lastCommandRaw = rawInput.trim();
    const trimmed = rawInput.trim();
    if (!trimmed) return;
    // DDEDIT / MLEADER: the typed line is annotation text, not a command.
    if (pendingText) {
      const f = pendingText;
      pendingText = null;
      cmdInput.value = "";
      cmdAutoEl.style.display = "none";
      logCmd(trimmed);
      f(trimmed);
      return;
    }
    // ESC is a key, not a command: the capture handler swallows the real key,
    // but a pasted or scripted "ESC" reached the parser and printed an
    // unknown-command error for the cancel key. Treat it as the cancel it means.
    if (/^ESC(APE)?$/i.test(trimmed)) {
      cmdInput.value = "";
      cmdAutoEl.style.display = "none";
      onEscape();
      return;
    }
    // Remember a command that was started as a bare token: the arguments the
    // user keeps typing belong to it (see the handoff below).
    // A bare command token arms the handoff; a line that starts another command
    // releases it; a line that is neither leaves it alone so the arguments can
    // still reach the command that is waiting for them.
    const firstToken = trimmed.split(/\s+/)[0];
    const firstIsCommand = CAD_COMMANDS.some((c) => c.name === resolveCadToken(firstToken, CAD_COMMANDS));
    if (!trimmed.includes(" ")) cmdTailOwner = firstIsCommand ? resolveCadToken(firstToken, CAD_COMMANDS) : null;
    else if (firstIsCommand) cmdTailOwner = null;

    cmdHistory.push(trimmed);
    cmdHistoryIdx = cmdHistory.length;
    cmdInput.value = "";
    cmdAutoEl.style.display = "none";

    logCmd(`Command: ${trimmed}`, true);

    // AutoCAD's typed snap overrides: while a drafting tool is waiting for a
    // point, END / MID / CEN / NOD / QUA / INT / INS / PER / TAN / NEA / APP /
    // PAR / EXT / GCEN arm a one-shot override. The gate matters: at the
    // command prompt the same words are commands, so PARALLEL (PAR), TANGENT
    // (TAN) and EXTRUDE (EXT) keep working exactly as before.
    if (isCadOverrideToolActive()) {
      const snapKind = cadSnapOverrideByName(trimmed);
      if (snapKind) {
        armCadSnapOverride(snapKind);
        return;
      }
    }

    // Typed point (x,y / @dx,dy / d<a / @d<a) while a drawing or modify tool is waiting for a point.
    if (!["select", "box", "pan", "zoomwin", "lasso"].includes(tool as string)) {
      const base = pts.length ? pts[pts.length - 1] : mod?.base ?? lastTypedPoint;
      const tp = parseTypedPoint(trimmed, base ?? null);
      if (tp) {
        const r = cv.getBoundingClientRect();
        const sp = M.worldToScreen(view, tp.x, tp.y);
        const init: PointerEventInit = { clientX: r.left + sp.x, clientY: r.top + sp.y, button: 0, buttons: 1, pointerId: 9001, pointerType: "mouse", isPrimary: true, bubbles: true };
        typedWorld = { x: tp.x, y: tp.y };
        try {
          cv.dispatchEvent(new PointerEvent("pointerdown", init));
          cv.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0 }));
        } finally {
          typedWorld = null;
        }
        lastTypedPoint = { x: tp.x, y: tp.y };
        logCmd(`Point: ${fmt(tp.x)}, ${fmt(tp.y)}`, true);
        draw();
        return;
      }
    }
    // US input: 12'6", 5'-6 1/2", 10" → numbers in the drawing's units (text commands are left alone).
    const imp = rewriteImperialInput(trimmed, doc?.units);
    if (imp.error) { logCmd(imp.error, true); return; }
    if (imp.changed) logCmd(`Interpreted as: ${imp.text}`, true);
    const parts = imp.text.split(/\s+/);
    const cmd = resolveCadToken(parts[0], CAD_COMMANDS);
    const arg = parts.slice(1).join(" ");

    // The line is not a command of its own and the previous command was started
    // bare: it is that command's arguments, arriving after the space that ran
    // it. Hand them over instead of reporting an unknown command.
    if (cmdTailOwner && !CAD_COMMANDS.some((c) => c.name === cmd)) {
      const owner = cmdTailOwner;
      cmdTailOwner = null;
      logCmd(`${owner}: arguments "${imp.text}".`, true);
      executeDrawingCommand(`${owner} ${imp.text}`);
      return;
    }

    // -DIMSTYLE keeps its prompt open after a bare command, so the arguments
    // typed after it still land. A line that starts another command releases
    // the prompt and runs as typed (stepDimStyle never eats a command).
    if (pendingDimStyle) {
      const step = stepDimStyle(pendingDimStyle, imp.text, {
        isCommand: (token: string) => CAD_COMMANDS.some((c) => c.name === resolveCadToken(token, CAD_COMMANDS)),
        hasStyle: (name: string) => dimStyleList.some((st) => st.name.toLowerCase() === name.toLowerCase()),
      });
      if (step.kind === "run") { pendingDimStyle = null; dimStyleCmd(step.args); return; }
      if (step.kind === "owe") { pendingDimStyle = step.args; logCmd(step.prompt, true); return; }
      pendingDimStyle = null;
    }

    // A command that asked for an option takes this line as that option. This
    // runs before any dispatch, so a single letter can never start a command
    // while a prompt is open.
    if (pendingOption) {
      const want = pendingOption;
      pendingOption = null;
      const option = (parts[0] ?? "").toUpperCase();
      if (!want.accept(option)) {
        logCmd(`${want.cmd}: "${option}" is not an option here - cancelled.`, true);
      }
      return;
    }

    // AutoCAD's Select objects options are typed at the prompt: they are pick
    // options, never commands. This runs before the dispatch chain so A, R, L,
    // C, W and F cannot start ARC, REDO, LINE, CIRCLE, WBLOCK or FILLET.
    if (consumeSelectStageInput(imp.text)) return;

    // A18: P at a "Select objects:" prompt restores the previous
    // selection instead of panning (P is the PAN alias everywhere else).
    if ((cmd === "P" || cmd === "PAN") && mod?.stage === "select") {
      restorePreviousSelection();
      return;
    }

    // Direct numeric entry: tool radius/length, or pending ROTATE/SCALE/OFFSET
    if (directNumberFromInput(imp.text) !== null) {
      const num = directNumberFromInput(imp.text) as number;
      if (applyDirectDistance(num)) {
        draw();
        return;
      }
      if (pendingNumeric) {
        const f = pendingNumeric;
        pendingNumeric = null;
        f(num);
        draw();
        return;
      }
    }
    // FILLET / CHAMFER in-tool options while the tool is picking (A6):
    // R = radius, D = distances, T / TRIM / NOTRIM = trim mode.
    if (handleFilletChamferOption(trimmed)) {
      draw();
      return;
    }
    // 2D-12: R / REFERENCE during a grip drag arms the Reference option
    // (move / rotate / scale against a user-picked reference point).
    if (gripDrag && /^(r|reference)$/i.test(trimmed)) {
      armGripReference();
      draw();
      return;
    }
    // CIRCLE option keywords while CIRCLE is active
    if (tool === "circle" && pts.length === 0) {
      const k = cmd;
      if (k === "2P" || k === "2") {
        circleMode = "2p";
        showAcadPrompt();
        return;
      }
      if (k === "3P" || k === "3") {
        circleMode = "3p";
        showAcadPrompt();
        return;
      }
    }
    // ARC option keywords while ARC is active (A10): C = centre-first or
    // start→centre, E = start→end, A = angle, R = radius, L = length.
    if (tool === "arc" && handleArcOption(trimmed)) {
      draw();
      return;
    }
    // PLINE option keywords while PLINE is active (A7): A = arc segment,
    // C = close in-tool, U = undo last point, W = width.
    if (tool === "poly" && handlePolyOption(trimmed)) {
      draw();
      return;
    }
    // RECTANG option keywords while RECTANG waits for its first corner
    // (2D-8): C = chamfer, E = elevation, F = fillet, T = thickness,
    // W = width, A = area.
    if (tool === "rect" && handleRectOption(trimmed)) {
      draw();
      return;
    }
    // Yes/No answer to the MIRROR "Erase source objects?" prompt
    if (pendingYesNo && /^(y|yes|n|no)$/i.test(trimmed)) {
      const f = pendingYesNo;
      pendingYesNo = null;
      f(/^y/i.test(trimmed));
      draw();
      return;
    }

    // KS / ALIASEDIT — command alias editor (drawing workspace-style abbreviations)
    if (cmd === "KS" || cmd === "ALIASEDIT" || cmd === "ALIASES" || cmd === "SHORTCUTS") {
      openCadAliasEditor(
        CAD_COMMANDS.map((c) => ({
          name: c.name,
          aliases: effectiveAliases(c.name, c.aliases),
          description: c.description,
        })),
        () => {
          /* aliases reloaded on next resolveCadToken */
        },
      );
      logCmd("KS — Command Aliases editor");
      return;
    }

    // AI agent bridge — open the dock that connects external AI clients
    if (cmd === "AGENT" || cmd === "AGENTBRIDGE" || cmd === "BRIDGE" || cmd === "ALPHACLI" || cmd === "ALPHACODE") {
      logCmd("AGENT — AI Agent Bridge");
      void import("../features/agent-bridge").then((m) => m.openAgentPanel()).catch(() => {});
      return;
    }

    // A9 BEDIT session guard: document-level commands are refused while a
    // block is being edited in place — saving, plotting, undo/redo, a new
    // drawing, closing, importing, purging or switching layouts would act
    // on the session's working copy instead of the drawing. Drawing and
    // editing commands pass through (they edit the session's entities);
    // BCLOSE / BEDIT are handled below in the main chain. The same guard
    // lives in the underlying functions (saveDxf, activate, ...) so ribbon
    // buttons and keyboard shortcuts are covered too. UNDO / REDO are NOT
    // blocked: they are session-scoped in the underlying functions (2D-21).
    if (blockEdit && ["QSAVE", "SAVE", "SAVEAS", "SA", "DWGSAVE", "EXPORTDWG", "SVGSAVE", "EXPORTSVG", "PLOT", "PRINT", "REFEDIT", "REFCLOSE", "RCLOSE", "NEW", "CLOSE", "LAYOUT", "LO", "IMPORT", "IMP", "PURGE", "PU"].includes(cmd)) {
      logCmd(`${cmd}: ${domT("not available inside BEDIT — close the session with BCLOSE first.")}`);
      return;
    }

    // Standard drawing workspace command matching
    if (cmd === "L" || cmd === "LINE") {
      setTool("line");
      return;
    }
    if (cmd === "PL" || cmd === "PLINE" || cmd === "POLYLINE") {
      setTool("poly");
      return;
    }
    if (cmd === "C" || cmd === "CIRCLE") {
      const opt = (arg || "").trim().toUpperCase();
      if (opt === "2P" || opt === "2") circleMode = "2p";
      else if (opt === "3P" || opt === "3") circleMode = "3p";
      else circleMode = "center";
      // Also allow: CIRCLE 2P as separate token flow via dynamic input
      setTool("circle");
      return;
    }
    if (cmd === "REC" || cmd === "RECTANG" || cmd === "RECTANGLE") {
      setTool("rect");
      return;
    }
    if (cmd === "A" || cmd === "ARC") {
      // ARC C starts centre-first (AutoCAD's ARC Center option); any other
      // argument keeps the 3-point flow. In-tool keywords (E/A/R/L) are
      // handled by handleArcOption while the tool is active.
      const opt = (arg || "").trim().toUpperCase();
      if (opt === "C" || opt === "CENTER") arcMode = "cse";
      else arcMode = "3p";
      setTool("arc");
      return;
    }
    if (cmd === "E" || cmd === "ERASE" || cmd === "DEL" || cmd === "DELETE") {
      eraseSelected();
      return;
    }
    if (cmd === "M" || cmd === "MOVE") {
      setTool("move");
      return;
    }
    if (cmd === "CO" || cmd === "COPY") {
      setTool("copy");
      return;
    }
    if (cmd === "RC" || cmd === "CLOUD" || cmd === "REVCLOUD" || cmd === "REVISIONCLOUD") {
      setTool("cloud");
      return;
    }
    if (cmd === "RO" || cmd === "ROTATE") {
      setTool("rotate");
      return;
    }
    if (cmd === "MI" || cmd === "MIRROR") {
      setTool("mirror");
      return;
    }
    if (cmd === "SC" || cmd === "SCALE") {
      setTool("scale");
      return;
    }
    if (cmd === "O" || cmd === "OFFSET") {
      setTool("offset");
      return;
    }
    if (cmd === "DI" || cmd === "DIST" || cmd === "DISTANCE") {
      setTool("dist");
      return;
    }
    if (cmd === "AA" || cmd === "AREA") {
      setTool("area");
      return;
    }
    if (cmd === "ID") {
      setTool("coord");
      return;
    }
    if (cmd === "LI" || cmd === "LIST") {
      showSelectionList();
      return;
    }
    if (cmd === "P" || cmd === "PAN") {
      setTool("pan");
      return;
    }
    if (cmd === "Z" || cmd === "ZOOM") {
      const sub = (arg || "").toUpperCase();
      if (sub && runZoomOption(sub)) return;
      // No option on the line: ask for one and take the next line as the
      // answer. The prompt must not fall through to dispatch - see
      // pendingOption.
      logCmd("ZOOM: specify option [All/Extents/Previous/Window/In/Out/Left/Right/Mid/Top/Bottom/Center/Dynamic/Object/Scale/scale factor]:", true);
      pendingOption = { cmd: "ZOOM", accept: (option: string) => runZoomOption(option) };
      return;
    }
    if (cmd === "LT" || cmd === "LTYPE" || cmd === "LINETYPE") {
      openLinetypeManager(styleApi);
      return;
    }
    if (cmd === "LTS" || cmd === "LTSCALE") {
      const v = Number(arg);
      if (doc && Number.isFinite(v) && v > 0) {
        doc.ltscale = v;
        logCmd(`LTSCALE = ${v}`);
        draw();
      } else logCmd(`LTSCALE = ${doc?.ltscale ?? 1}. Enter a positive number, e.g. LTSCALE 2`);
      return;
    }
    // 2D-30: annotation scale (CANNOSCALE). No argument reports the
    // current scale; a bare factor ("2") or a ratio ("1:50") sets it.
    if (cmd === "CANNOSCALE" || cmd === "ANNOSCALE") {
      if (!arg) {
        logCmd(`CANNOSCALE: annotation scale ${Ann.formatAnnoScale(annoScale)} (factor ${annoScale}).`);
        return;
      }
      const v = Ann.parseAnnoScale(arg);
      if (v === null) {
        logCmd(`CANNOSCALE: enter a positive scale, e.g. CANNOSCALE 2 or CANNOSCALE 1:50 (current ${Ann.formatAnnoScale(annoScale)}).`);
        return;
      }
      setAnnoScale(v);
      return;
    }
    if (cmd === "ST" || cmd === "STYLE") {
      openTextStyleManager(styleApi);
      return;
    }
    if (cmd === "T" || cmd === "DT" || cmd === "DTEXT" || cmd === "TEXT") {
      setTool("text");
      logCmd("Click to place text.");
      return;
    }
    if (cmd === "MT" || cmd === "MTEXT") {
      setTool("mtext");
      logCmd("Click the first corner of the text column, then the opposite corner.");
      return;
    }
    if (cmd === "MA" || cmd === "MATCHPROP") {
      setTool("match");
      logCmd("MATCHPROP: select the source object.");
      return;
    }
    if (cmd === "LA" || cmd === "LAYER" || cmd === "LAYERS") {
      openLayerPropertiesManager();
      return;
    }
    if (cmd === "NCSCHECK" || cmd === "NCS") {
      if (!doc) { logCmd("NCSCHECK: no drawing is open."); return; }
      const a = auditNcsLayers(doc.layers.map((l) => l.name));
      logCmd(`NCSCHECK: ${a.conforming} of ${a.total - a.exempt} layers match the NCS format (${a.exempt} system layer(s) skipped). Format and discipline letter only — group codes are not checked against the published list.`);
      for (const o of a.offenders.slice(0, 20)) logCmd(`  ${o.layer} — ${o.issues[0]}`);
      if (a.offenders.length > 20) logCmd(`  …and ${a.offenders.length - 20} more.`);
      return;
    }
    if (cmd === "PR" || cmd === "PROPERTIES" || cmd === "CH") {
      propsEl.scrollIntoView({ behavior: "smooth" });
      logCmd("Properties palette focused.");
      return;
    }
    if (cmd === "RE" || cmd === "REGEN" || cmd === "REA" || cmd === "REGENALL") {
      if (bounds) idx = M.buildIndex(ents, bounds);
      draw();
      logCmd("Regenerating model...");
      return;
    }
    if (cmd === "UN" || cmd === "UNITS") {
      openUnitsDialog();
      return;
    }
    if (cmd === "PLAN" || cmd === "STRAIGHTEN" || cmd === "UPRIGHT") {
      straightenDrawing();
      return;
    }
    if (cmd === "3DORBIT" || cmd === "3DO" || cmd === "ORBIT") {
      setOrbitMode(!orbitMode);
      return;
    }
    if (cmd === "GROUP" || cmd === "G") {
      if (!sel.size) { logCmd("GROUP: select objects first."); return; }
      const gname = (parts[1] || "").trim() || `G${cadGroups.size + 1}`;
      const members = [...sel].map((i) => ents[i]).filter(Boolean) as DxfEntity[];
      AcadParity.ensureGroup(cadGroups, gname, members);
      logCmd(`GROUP: "${gname}" · ${members.length} object(s).`);
      AcadParity.touchClock(drawingClock);
      return;
    }
    if (cmd === "UNGROUP" || cmd === "UNG") {
      const gname = (parts[1] || "").trim();
      if (gname) {
        const n = AcadParity.ungroup(cadGroups, gname);
        logCmd(n ? `UNGROUP: dissolved "${gname}" (${n} members).` : `UNGROUP: group "${gname}" not found.`);
      } else if (sel.size) {
        const members = [...sel].map((i) => ents[i]).filter(Boolean) as DxfEntity[];
        const n = AcadParity.ungroup(cadGroups, undefined, members);
        logCmd(`UNGROUP: removed selection from groups (${n} memberships).`);
      } else logCmd("UNGROUP: select objects or UNGROUP <name>.");
      return;
    }
    if (cmd === "GROUPEDIT" || cmd === "GEDIT") {
      const gname = (parts[1] || "").trim();
      if (!gname || !sel.size) { logCmd("GROUPEDIT: GROUPEDIT <name> with a selection."); return; }
      const members = [...sel].map((i) => ents[i]).filter(Boolean) as DxfEntity[];
      AcadParity.ensureGroup(cadGroups, gname, members);
      logCmd(`GROUPEDIT: added ${members.length} to "${gname}".`);
      return;
    }
    if (cmd === "STATUS" || cmd === "STAT") {
      const report = AcadParity.statusReport(doc, ents, {
        name, hidden: hidden.size, groups: cadGroups.size, xrefs: xrefs.length,
      });
      logCmd(report);
      try { void uiAlert(report); } catch { /* */ }
      return;
    }
    if (cmd === "TIME") {
      const report = AcadParity.timeReport(drawingClock, name || "(unnamed)");
      logCmd(report);
      try { void uiAlert(report); } catch { /* */ }
      return;
    }
    if (cmd === "SPELL" || cmd === "SP") {
      const hits = AcadParity.spellCheckTexts(ents);
      if (!hits.length) { logCmd("SPELL: no issues found in TEXT objects."); return; }
      logCmd(`SPELL: ${hits.length} possible issue(s):`);
      for (const h of hits.slice(0, 30)) logCmd(`  "${h.word}" in "${h.text.slice(0, 40)}"`);
      return;
    }
    if (cmd === "OPTIONS" || cmd === "OP" || cmd === "PREFERENCES") {
      openCadOptionsDialog();
      return;
    }
    if (cmd === "LAYOUT" || cmd === "LO") {
      if (!doc) { logCmd("LAYOUT: open a drawing first."); return; }
      const sub = (parts[1] || "LIST").toUpperCase();
      if (sub === "NEW" || sub === "N") {
        // Creates the layout and makes it current, like AutoCAD's LAYOUT New.
        createLayoutAndActivate(parts.slice(2).join(" ") || undefined);
        return;
      }
      if (sub === "DELETE" || sub === "DEL" || sub === "D") {
        const target = parts.slice(2).join(" ");
        if (!target) { logCmd("LAYOUT: LAYOUT DELETE <name|number>."); return; }
        void deleteLayoutAndActivate(target);
        return;
      }
      const list = (doc.layouts ?? []).map((l, i) => `  ${i + 1}. ${l.name} (${l.entities.length} ents)`).join("\n") || "  (none)";
      logCmd("LAYOUTS:\n  Model (" + modelEnts.length + " ents)\n" + list);
      return;
    }
    if (cmd === "XREF" || cmd === "XR") {
      void attachXrefInteractive();
      return;
    }
    if (cmd === "XDETACH" || cmd === "XREFDETACH") {
      const xn = (parts[1] || "").trim();
      if (!xn) { logCmd("XDETACH: specify XREF name."); return; }
      detachXref(xn);
      return;
    }
    if (cmd === "QLEADER" || cmd === "QLE") {
      setTool("leader");
      logCmd("QLEADER: specify leader start point.");
      return;
    }
    if (cmd === "MLINE" || cmd === "ML") {
      const w = Number(parts[1]);
      if (Number.isFinite(w) && w > 0) mlineWidth = w;
      pts = [];
      setTool("mline");
      logCmd(`${domT("MLINE: width")}=${mlineWidth} — ${domT("specify first point.")}`);
      return;
    }
    if (cmd === "REPLACE" || cmd === "FINDREPLACE") {
      const find = parts[1];
      const rep = parts.slice(2).join(" ");
      if (!find) { logCmd("REPLACE: REPLACE <find> <replace>"); return; }
      const { count, entities } = AcadParity.replaceText(ents, find, rep ?? "");
      if (!count) { logCmd("REPLACE: 0 matches."); return; }
      const before = ents.slice();
      ents = entities;
      // 2D-21: inside a BEDIT session the replacement applies to the
      // session's list only — never rebind the stashed model or doc.entities.
      if (layoutI < 0 && !blockEdit) { modelEnts = ents; doc!.entities = ents; }
      else if (doc?.layouts?.[layoutI]) doc.layouts[layoutI].entities = ents;
      try { commitModify(before, ents); } catch { markDirty(); }
            draw();
      logCmd(`REPLACE: ${count} text object(s) updated.`);
      return;
    }
    if (cmd === "COPYBASE" || cmd === "CB") {
      if (!sel.size) { logCmd("COPYBASE: select objects first."); return; }
      setTool("copybase");
      logCmd("COPYBASE: specify base point.");
      return;
    }
    if (cmd === "PASTEBLOCK" || cmd === "PB") {
      setTool("pasteblock");
      logCmd("PASTEBLOCK: specify insertion point for clipboard as block.");
      return;
    }
    if (cmd === "REFEDIT") {
      // RE also = REGEN in some sets — only REFEDIT name and RE when unique
      const bn = parts[1] || "";
      if (!bn) {
        const names = blockLib.names();
        logCmd(names.length ? `REFEDIT: REFEDIT <blockname>. Blocks: ${names.slice(0, 20).join(", ")}` : "REFEDIT: no blocks in library.");
        return;
      }
      const def = blockLib.get(bn);
      if (!def) { logCmd(`REFEDIT: block "${bn}" not found.`); return; }
      refEditName = bn;
      // Load definition entities into model for editing
      const inst = instantiateBlock(def, def.base, { scale: 1, rotation: 0 });
      addEntities(inst);
      logCmd(`REFEDIT: editing "${bn}" — ${inst.length} entities added. Modify, then REFCLOSE.`);
      return;
    }
    if (cmd === "REFCLOSE" || cmd === "RCLOSE") {
      if (!refEditName) { logCmd("REFCLOSE: no REFEDIT session active."); return; }
      if (!sel.size) { logCmd("REFCLOSE: select the edited entities to save back into the block."); return; }
      const members = [...sel].map((i) => ents[i]).filter(Boolean) as DxfEntity[];
      const base = { x: 0, y: 0 };
      const def = makeBlock(refEditName, members, base, doc?.layers as any, "REFEDIT");
      blockLib.add(def, true);
            logCmd(`REFCLOSE: block "${refEditName}" redefined (${members.length} entities).`);
      refEditName = null;
      markDirty();
      return;
    }
    if (cmd === "BEDIT" || cmd === "BE") {
      openBlockEdit(parts[1]);
      return;
    }
    if (cmd === "BCLOSE" || cmd === "BC") {
      const a = (parts[1] ?? "").toUpperCase();
      if (a === "DISCARD" || a === "D") closeBlockEdit(true);
      else if (!a) closeBlockEdit(false);
      else logCmd("BCLOSE: BCLOSE saves the block; BCLOSE DISCARD abandons the session.");
      return;
    }
    // A9: author dynamic-block parameters (linear / rotation / flip /
    // visibility / lookup) on a block definition. Values are evaluated in
    // block space and shown on every instance; the base definition is
    // never rewritten by evaluation. Imported DWG parameters are out of
    // reach (Rust-side dynamic-block evaluation) — this is the authored
    // in-editor model only.
    if (cmd === "DYNPARAM" || cmd === "DP") {
      const bn = parts[1];
      const sub = (parts[2] || "").toUpperCase();
      if (!bn || !sub) {
        logCmd("DYNPARAM: DYNPARAM <block> LIST | LINEAR <name> <bx> <by> <angle> <baseValue> [indices…] | ROTATION <name> <bx> <by> <baseValue> [indices…] | FLIP <name> <bx> <by> <X|Y> [indices…] | VISIBILITY <name> <state1> <state2> […] | LOOKUP <name> <value> <param>=<value> […] | REMOVE <id>");
        return;
      }
      const def = doc?.blocks ? Dyn9.findDynBlockDef(doc.blocks, bn) : undefined;
      if (!def) { logCmd(`DYNPARAM: no block "${bn}".`); return; }
      let set = dynParamStore.get(bn);
      if (sub === "LIST") {
        if (!set || !set.params.length) { logCmd(`DYNPARAM "${bn}": no parameters.`); return; }
        logCmd(`DYNPARAM "${bn}":`);
        for (const p of set.params) {
          const cur = resolvedDynValues(set, undefined)[p.id];
          logCmd(`  ${p.id}  ${p.kind}  ${p.name}  = ${String(cur)}${p.kind === "visibility" ? `  states: ${p.states.map((s) => s.name).join(", ")}` : ""}`);
        }
        return;
      }
      if (sub === "REMOVE") {
        if (!set) { logCmd(`DYNPARAM "${bn}": no parameters.`); return; }
        const id = parts[3];
        if (!set.params.some((p) => p.id === id)) { logCmd(`DYNPARAM: no parameter "${id}" on "${bn}".`); return; }
        set.params = set.params.filter((p) => p.id !== id);
        delete set.values[id];
        dynParamStore.set(set);
        saveDynParamSet(bn);
        logCmd(`DYNPARAM: removed "${id}" from "${bn}".`);
        draw();
        showProps();
        return;
      }
      if (!set) {
        set = { blockName: def.name, params: [], values: {} };
        dynParamStore.set(set);
      }
      const slug = (name: string): string => {
        let base = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "param";
        let id = base;
        let n = 2;
        while (set!.params.some((p) => p.id === id)) id = `${base}_${n++}`;
        return id;
      };
      // Entity indices the action applies to: explicit trailing numbers,
      // else the session selection when editing this block, else all.
      const indices = (from: number): number[] => {
        const explicit: number[] = [];
        for (let k = from; k < parts.length; k++) {
          const v = Number(parts[k]);
          if (Number.isFinite(v) && Number.isInteger(v) && v >= 0 && v < def.entities.length) explicit.push(v);
        }
        if (explicit.length) return [...new Set(explicit)].sort((a, b) => a - b);
        if (blockEdit && blockEdit.session.name.toUpperCase() === bn.toUpperCase() && sel.size) return [...sel].sort((a, b) => a - b);
        return def.entities.map((_, i) => i);
      };
      if (sub === "LINEAR") {
        const pname = parts[3];
        const bx = Number(parts[4]), by = Number(parts[5]), ang = Number(parts[6]), base = Number(parts[7]);
        if (!pname || ![bx, by, ang, base].every(Number.isFinite)) { logCmd("DYNPARAM LINEAR: DYNPARAM <block> LINEAR <name> <bx> <by> <angle> <baseValue> [indices…]"); return; }
        const param: Dyn9.DynLinearParam = { kind: "linear", id: slug(pname), name: pname, basePoint: { x: bx, y: by }, angle: ang, value: base, baseValue: base, selection: indices(8) };
        const err = Dyn9.validateDynParam(param, set.params);
        if (err) { logCmd(`DYNPARAM: ${err}`); return; }
        set.params.push(param);
        set.values[param.id] = base;
        dynParamStore.set(set);
        saveDynParamSet(bn);
        logCmd(`DYNPARAM: linear "${pname}" on "${bn}" — base (${bx}, ${by}) angle ${ang}°, value ${base}, ${param.selection.length} object(s).`);
        draw();
        showProps();
        return;
      }
      if (sub === "ROTATION") {
        const pname = parts[3];
        const bx = Number(parts[4]), by = Number(parts[5]), base = Number(parts[6]);
        if (!pname || ![bx, by, base].every(Number.isFinite)) { logCmd("DYNPARAM ROTATION: DYNPARAM <block> ROTATION <name> <bx> <by> <baseValue> [indices…]"); return; }
        const param: Dyn9.DynRotationParam = { kind: "rotation", id: slug(pname), name: pname, basePoint: { x: bx, y: by }, value: base, baseValue: base, selection: indices(7) };
        const err = Dyn9.validateDynParam(param, set.params);
        if (err) { logCmd(`DYNPARAM: ${err}`); return; }
        set.params.push(param);
        set.values[param.id] = base;
        dynParamStore.set(set);
        saveDynParamSet(bn);
        logCmd(`DYNPARAM: rotation "${pname}" on "${bn}" — base (${bx}, ${by}), value ${base}°, ${param.selection.length} object(s).`);
        draw();
        showProps();
        return;
      }
      if (sub === "FLIP") {
        const pname = parts[3];
        const bx = Number(parts[4]), by = Number(parts[5]);
        const axis = (parts[6] || "X").toLowerCase() === "y" ? "y" : "x";
        if (!pname || ![bx, by].every(Number.isFinite)) { logCmd("DYNPARAM FLIP: DYNPARAM <block> FLIP <name> <bx> <by> <X|Y> [indices…]"); return; }
        const param: Dyn9.DynFlipParam = { kind: "flip", id: slug(pname), name: pname, basePoint: { x: bx, y: by }, axis, value: false, selection: indices(7) };
        const err = Dyn9.validateDynParam(param, set.params);
        if (err) { logCmd(`DYNPARAM: ${err}`); return; }
        set.params.push(param);
        set.values[param.id] = false;
        dynParamStore.set(set);
        saveDynParamSet(bn);
        logCmd(`DYNPARAM: flip "${pname}" on "${bn}" — axis ${axis.toUpperCase()} through (${bx}, ${by}), ${param.selection.length} object(s).`);
        draw();
        showProps();
        return;
      }
      if (sub === "VISIBILITY") {
        const pname = parts[3];
        const states = parts.slice(4);
        if (!pname || states.length < 2) { logCmd("DYNPARAM VISIBILITY: DYNPARAM <block> VISIBILITY <name> <state1> <state2> […] (≥2 states)"); return; }
        const param: Dyn9.DynVisibilityParam = { kind: "visibility", id: slug(pname), name: pname, states: states.map((s) => ({ name: s, hidden: [] })), value: states[0], selection: [] };
        const err = Dyn9.validateDynParam(param, set.params);
        if (err) { logCmd(`DYNPARAM: ${err}`); return; }
        set.params.push(param);
        set.values[param.id] = states[0];
        dynParamStore.set(set);
        saveDynParamSet(bn);
        logCmd(`DYNPARAM: visibility "${pname}" on "${bn}" — states: ${states.join(", ")} (default ${states[0]}; DYNVIS hides objects per state).`);
        draw();
        showProps();
        return;
      }
      if (sub === "LOOKUP") {
        const pname = parts[3];
        const value = parts[4];
        if (!pname || !value) { logCmd("DYNPARAM LOOKUP: DYNPARAM <block> LOOKUP <name> <value> <param>=<value> […]"); return; }
        const coerce = (target: Dyn9.DynParam, raw: string): Dyn9.DynValue | null => {
          if (target.kind === "linear" || target.kind === "rotation") {
            const n = Number(raw);
            return Number.isFinite(n) ? n : null;
          }
          if (target.kind === "flip") {
            if (raw.toLowerCase() === "true") return true;
            if (raw.toLowerCase() === "false") return false;
            return null;
          }
          if (target.kind === "visibility") return target.states.some((s) => s.name === raw) ? raw : null;
          return raw;
        };
        const sets: Record<string, Dyn9.DynValue> = {};
        for (let k = 5; k < parts.length; k++) {
          const eq = parts[k].indexOf("=");
          if (eq <= 0) { logCmd(`DYNPARAM LOOKUP: "${parts[k]}" is not <param>=<value>.`); return; }
          const pid = parts[k].slice(0, eq);
          const raw = parts[k].slice(eq + 1);
          const target = set.params.find((p) => p.id === pid || p.name.toUpperCase() === pid.toUpperCase());
          if (!target) { logCmd(`DYNPARAM LOOKUP: no parameter "${pid}" on "${bn}".`); return; }
          if (target.kind === "lookup") { logCmd("DYNPARAM LOOKUP: a lookup cannot drive another lookup."); return; }
          const v = coerce(target, raw);
          if (v === null) { logCmd(`DYNPARAM LOOKUP: "${raw}" is not a valid value for ${target.kind} "${target.name}".`); return; }
          sets[target.id] = v;
        }
        if (!Object.keys(sets).length) { logCmd("DYNPARAM LOOKUP: DYNPARAM <block> LOOKUP <name> <value> <param>=<value> […]"); return; }
        const existing = set.params.find((p): p is Dyn9.DynLookupParam => p.kind === "lookup" && p.name.toUpperCase() === pname.toUpperCase());
        if (existing) {
          if (existing.table.some((r) => r.value === value)) { logCmd(`DYNPARAM LOOKUP: "${bn}" already has a row "${value}" in "${pname}".`); return; }
          existing.table.push({ value, sets });
          const err = Dyn9.validateDynParam(existing, set.params.filter((p) => p !== existing));
          if (err) { logCmd(`DYNPARAM: ${err}`); return; }
          dynParamStore.set(set);
          saveDynParamSet(bn);
          logCmd(`DYNPARAM: lookup "${pname}" on "${bn}" — row "${value}" added (drives ${Object.keys(sets).map((id) => set.params.find((q) => q.id === id)?.name ?? id).join(", ")}; change the lookup value to change them).`);
        } else {
          const param: Dyn9.DynLookupParam = { kind: "lookup", id: slug(pname), name: pname, table: [{ value, sets }], value, selection: [] };
          const err = Dyn9.validateDynParam(param, set.params);
          if (err) { logCmd(`DYNPARAM: ${err}`); return; }
          set.params.push(param);
          set.values[param.id] = value;
          dynParamStore.set(set);
          saveDynParamSet(bn);
          logCmd(`DYNPARAM: lookup "${pname}" on "${bn}" — row "${value}" added (drives ${Object.keys(sets).map((id) => set.params.find((q) => q.id === id)?.name ?? id).join(", ")}; change the lookup value to change them).`);
        }
        draw();
        showProps();
        return;
      }
      logCmd(`DYNPARAM: unknown form "${sub}". DYNPARAM ${bn} LIST`);
      return;
    }
    // A9: hide / show objects in a visibility state, inside a BEDIT session.
    // DYNVIS <state> hides the selection in that state; DYNVIS <state> SHOW
    // unhides the selection (or everything, with no selection).
    if (cmd === "DYNVIS") {
      if (!blockEdit) { logCmd("DYNVIS: open a block for editing first (BEDIT)."); return; }
      const set = dynParamStore.get(blockEdit.session.name);
      const vis = set?.params.find((p): p is Dyn9.DynVisibilityParam => p.kind === "visibility");
      if (!set || !vis) { logCmd(`DYNVIS: no visibility parameter on "${blockEdit.session.name}" (DYNPARAM … VISIBILITY).`); return; }
      const state = vis.states.find((s) => s.name.toUpperCase() === (parts[1] ?? "").toUpperCase());
      if (!state) { logCmd(`DYNVIS: unknown state "${parts[1]}". States: ${vis.states.map((s) => s.name).join(", ")}.`); return; }
      const show = (parts[2] ?? "").toUpperCase() === "SHOW";
      if (show && !sel.size) {
        state.hidden = [];
        logCmd(`DYNVIS: state "${state.name}" now shows all ${blockEdit.session.entities.length} object(s).`);
      } else if (show) {
        const idx = [...sel].sort((a, b) => a - b);
        state.hidden = state.hidden.filter((i) => !idx.includes(i));
        logCmd(`DYNVIS: showed ${idx.length} object(s) in state "${state.name}".`);
      } else {
        if (!sel.size) { logCmd("DYNVIS: select the objects to hide in this state first (or DYNVIS <state> SHOW)."); return; }
        const idx = [...sel].sort((a, b) => a - b);
        state.hidden = [...new Set([...state.hidden, ...idx])].sort((a, b) => a - b);
        logCmd(`DYNVIS: hid ${idx.length} object(s) in state "${state.name}".`);
      }
      // The edited state becomes the current state so the session preview follows.
      setDynDefault(set, vis.id, state.name);
      dynParamStore.set(set);
      saveDynParamSet(set.blockName);
      applyDynVisibilityToSession();
      draw();
      showProps();
      return;
    }
    if (cmd === "REGION" || cmd === "REG") {
      const closed = ents.filter((e) => AcadParity.isClosedPoly(e));
      if (!closed.length) { logCmd("REGION: no closed polylines found."); return; }
      let total = 0;
      for (const e of closed) {
        if (e.type !== "LWPOLYLINE") continue;
        const a = AcadParity.polylineArea(e.points);
        total += a;
        logCmd(`  region area = ${a.toFixed(4)}`);
      }
      logCmd(`REGION: ${closed.length} closed poly(s), total area ${total.toFixed(4)}`);
      return;
    }
    if (cmd === "DSETTINGS" || cmd === "DS" || cmd === "SE" || cmd === "SETTINGS") {
      openCadOptionsDialog();
      return;
    }
    if (cmd === "LAYERP" || cmd === "LAYERPREV") {
      const prev = layerVisStack.pop();
      if (!prev) { logCmd("LAYERP: no previous layer state."); return; }
      hidden.clear();
      prev.forEach((n) => hidden.add(n));
      buildLayers();
      draw();
      logCmd("LAYERP: restored previous layer visibility.");
      scheduleSessionSave();
      return;
    }
    if (cmd === "ATTEDIT" || cmd === "ATE") {
      if (!sel.size) { logCmd("ATTEDIT: select a block reference with attributes (or a TEXT) first."); return; }
      const e = ents[[...sel][0]];
      if (e && e.type === "INSERT") {
        const attrs = e.attributes ?? [];
        if (!attrs.length) { logCmd(`ATTEDIT: block "${e.name}" has no attributes.`); return; }
        void (async () => {
          const r = await openFormModal({
            title: `Edit attributes — ${e.name}`,
            fields: attrs.map((a, i) => ({ kind: "text" as const, key: `a${i}`, label: a.tag, default: a.value })),
            submitLabel: "Apply",
          });
          if (!r) { logCmd("ATTEDIT cancelled."); return; }
          const vals: Record<string, string> = {};
          attrs.forEach((a, i) => { vals[a.tag] = String(r[`a${i}`] ?? ""); });
          const res = BE.atteditInsert(e, vals);
          if (!res.changed.length) { logCmd("ATTEDIT: no attribute changed."); return; }
          commitModify([e], [res.insert]);
          draw();
          logCmd(`ATTEDIT: updated ${res.changed.join(", ")}.`);
        })();
        return;
      }
      if (!e || e.type !== "TEXT") { logCmd("ATTEDIT: select a block reference or a TEXT object."); return; }
      void (async () => {
        const nv = await promptLine("ATTEDIT", "New text", String((e as any).value ?? ""), "value");
        if (nv == null) return;
        const before = [e];
        const after = [{ ...e, value: nv } as DxfEntity];
        commitModify(before, after);
        draw();
        logCmd("ATTEDIT: text updated.");
      })();
      return;
    }
    if (cmd === "MVIEW" || cmd === "MV") {
      if (!doc) { logCmd("MVIEW: open a drawing first."); return; }
      if (layoutI < 0 || !doc.layouts?.[layoutI]) {
        logCmd("MVIEW: switch to a paper layout first (LAYOUT NEW / layout tab).");
        return;
      }
      setTool("mview");
      logCmd("MVIEW: specify the first corner of the viewport.");
      return;
    }
    if (cmd === "VPORT" || cmd === "VP") {
      openVportDialog();
      return;
    }
    if (cmd === "PAGESETUP" || cmd === "PAGE") {
      const nm = parts.slice(1).join(" ").trim();
      if (nm) {
        // PAGESETUP <name>: apply that named setup to the current layout.
        const s = doc?.pageSetups?.[nm];
        if (!s) { logCmd(`PAGESETUP: no setup named "${nm}" — use PAGESETUP to create one.`); return; }
        if (!doc || layoutI < 0 || !doc.layouts?.[layoutI]) { logCmd("PAGESETUP: switch to a paper layout first."); return; }
        doc.layouts[layoutI] = Vp8.applyPageSetupToLayout(doc.layouts[layoutI], s);
        markDirty();
        draw();
        logCmd(`PAGESETUP: "${nm}" applied to "${doc.layouts[layoutI].name}" (${s.paper}, ${Vp8.plotScaleLabel(s.scale)}, ${s.area}).`);
        return;
      }
      openPageSetupDialog();
      return;
    }
    if (cmd === "HATCHBOUNDARY" || cmd === "HB") {
      if (!sel.size) { logCmd("HATCHBOUNDARY: select a hatch polyline."); return; }
      const out: DxfEntity[] = [];
      for (const i of sel) {
        const e = ents[i];
        if (!e || e.type !== "LWPOLYLINE") continue;
        const loops = (e as any).hatch?.loops as Array<Array<{x:number;y:number}>> | undefined;
        const pts = loops?.[0] ?? e.points;
        if (!pts?.length) continue;
        out.push({
          type: "LWPOLYLINE",
          layer: currentLayer,
          points: pts.map((p: any) => ({ x: p.x, y: p.y })),
          closed: true,
        } as DxfEntity);
      }
      if (!out.length) { logCmd("HATCHBOUNDARY: no hatch boundary found on selection."); return; }
      addEntities(out);
      logCmd(`HATCHBOUNDARY: created ${out.length} boundary polyline(s).`);
      return;
    }
    if (cmd === "EXPORT" || cmd === "EXP") {
      const kind = (parts[1] || "PDF").toUpperCase();
      if (kind === "SVG") { logCmd("EXPORT SVG: use SVGSAVE."); return; }
      if (kind === "PNG") { logCmd("EXPORT PNG: use SHAREVIEW."); return; }
      logCmd("EXPORT PDF: use PLOT.");
      return;
    }
    if (cmd === "UNION" || cmd === "UNI") { booleanTwoSelected("union"); return; }
    if (cmd === "SUBTRACT" || cmd === "SU") { booleanTwoSelected("subtract"); return; }
    if (cmd === "INTERSECT" || cmd === "IN") { booleanTwoSelected("intersect"); return; }
    if (cmd === "EXTRUDE" || cmd === "EXT") {
      const h = Number(parts[1]);
      if (!Number.isFinite(h) || h <= 0) { logCmd("EXTRUDE: EXTRUDE <height> with a closed polyline selected."); return; }
      if (!sel.size) { logCmd("EXTRUDE: select a closed polyline."); return; }
      let n = 0;
      for (const i of sel) {
        const e = ents[i];
        const ring = closedPolyPoints(e);
        if (!ring) continue;
        const mesh = PolyBool.extrudeMesh(ring, h);
        solidMeshes.push({ id: `S${Date.now()}_${n}`, ...mesh, height: h });
        // Store height on entity meta for round-trip awareness
        (e as any).meta = { ...(e as any).meta, extrudeHeight: h, solid: true };
        n++;
      }
      logCmd(n ? `EXTRUDE: ${n} solid(s) height=${h} (3D mesh stored for preview).` : "EXTRUDE: no closed poly in selection.");
      markDirty();
      return;
    }
    if (cmd === "BOX") {
      const w = Number(parts[1]) || 1000;
      const d = Number(parts[2]) || 1000;
      const h = Number(parts[3]) || 1000;
      setTool("box3d");
      box3dDimensions = { w, d, h };
      logCmd(`BOX ${w}×${d}×${h}: specify insertion corner.`);
      return;
    }
    if (cmd === "CYLINDER" || cmd === "CYL") {
      const r = Number(parts[1]) || 500;
      const h = Number(parts[2]) || 1000;
      setTool("cyl3d");
      cylinder3dDimensions = { r, h };
      logCmd(`CYLINDER r=${r} h=${h}: specify center.`);
      return;
    }
    if (cmd === "SHEETSET" || cmd === "SSM" || cmd === "SHEETSETMANAGER") {
      const sub = (parts[1] || "LIST").toUpperCase();
      if (sub === "ADD") {
        const nm = parts.slice(2).join(" ") || `Sheet ${sheetSet.sheets.length + 1}`;
        const layoutName = layoutI >= 0 && doc?.layouts?.[layoutI] ? doc.layouts[layoutI].name : "Model";
        const sh = AcadAdv.addSheet(sheetSet, nm, layoutName);
        logCmd(`SHEETSET: added ${sh.number} — ${sh.name} (${layoutName})`);
        return;
      }
      if (sub === "NAME" && parts[2]) {
        sheetSet.name = parts.slice(2).join(" ");
        AcadAdv.saveSheetSet(sheetSet);
        logCmd(`SHEETSET: renamed to "${sheetSet.name}"`);
        return;
      }
      logCmd(`Sheet set: ${sheetSet.name}`);
      if (!sheetSet.sheets.length) logCmd("  (empty — SHEETSET ADD <name>)");
      for (const s of sheetSet.sheets) logCmd(`  ${s.number}  ${s.name}  [${s.layoutName || "—"}]`);
      return;
    }
    if (cmd === "XREFMAN" || cmd === "XREFMANAGER" || cmd === "XRMAN") {
      openXrefManagerDialog();
      return;
    }
    if (cmd === "LISP" || cmd === "LSP") {
      const src = parts.slice(1).join(" ");
      if (!src) {
        logCmd('LISP: (command "CIRCLE")  (setq a 10)  (defun sq (x) (* x x))  (princ (sq 4))');
        return;
      }
      // Allow multi-token: LISP (setq a 1)(command "STATUS")
      const logs = AcadAdv.runLispProgram(src, {
        command: (args) => executeDrawingCommand(args.join(" ")),
        getvar: (n) => {
          const k = n.toUpperCase();
          if (k === "ORTHOMODE") return orthoOn ? 1 : 0;
          if (k === "SNAPMODE") return gridSnapOn ? 1 : 0;
          if (k === "TRIMMODE") return trimMode ? 1 : 0;
          if (k === "PLINEWID") return getPlineWidthStore(0);
          if (k === "GRIDMODE") return showGrid ? 1 : 0;
          if (k === "CLAYER") return currentLayer;
          return null;
        },
        setvar: (n, v) => {
          const k = n.toUpperCase();
          if (k === "ORTHOMODE") orthoOn = Number(v) !== 0;
          if (k === "SNAPMODE") gridSnapOn = Number(v) !== 0;
          if (k === "TRIMMODE") trimMode = Number(v) !== 0;
          if (k === "PLINEWID" && Number(v) >= 0) setPlineWidthStore(Number(v));
          if (k === "GRIDMODE") showGrid = Number(v) !== 0;
          if (k === "CLAYER") currentLayer = String(v);
          updateStatus();
          draw();
        },
      });
      for (const L of logs) logCmd(L);
      return;
    }
    if (cmd === "DYNBLOCK" || cmd === "DB") {
      const bn = parts[1];
      if (!bn) { logCmd("DYNBLOCK: DYNBLOCK <block> [state|STRETCH dx dy|FLIP X|Y]"); return; }
      const sub = (parts[2] || "").toUpperCase();
      if (sub === "STRETCH") {
        const dx = Number(parts[3]) || 0;
        const dy = Number(parts[4]) || 0;
        AcadAdv.defineDynBlockStretchFlip(dynBlocks, bn, { stretch: { dx, dy } });
        logCmd(`DYNBLOCK: "${bn}" stretch action dx=${dx} dy=${dy}`);
        return;
      }
      if (sub === "FLIP") {
        const axis = (parts[3] || "X").toLowerCase() === "y" ? "y" : "x";
        AcadAdv.defineDynBlockStretchFlip(dynBlocks, bn, { flip: axis as "x" | "y" });
        logCmd(`DYNBLOCK: "${bn}" flip ${axis}`);
        return;
      }
      if (!sub) {
        const rich = AcadAdv.loadDynBlockRich(bn);
        const d = dynBlocks.get(bn);
        if (!d && !rich) {
          AcadAdv.defineDynBlockStretchFlip(dynBlocks, bn, { stretch: { dx: 100, dy: 0 }, flip: "x" });
          logCmd(`DYNBLOCK: defined Default/Stretched/Flipped + stretch/flip for "${bn}"`);
          return;
        }
        logCmd(`DYNBLOCK "${bn}" states=${(d?.states.map((s) => s.name) || rich?.states || []).join(",")}`);
        return;
      }
      if (dynBlocks.setState(bn, parts[2])) {
        // A9: a visibility parameter with a state of this name drives the
        // switch instead of the legacy destructive polyline stretch below
        // (the evaluated geometry follows; the definition is untouched).
        if (setDynVisibilityState(bn, parts[2])) {
          logCmd(`DYNBLOCK: "${bn}" → "${parts[2]}" (visibility parameter).`);
        } else {
          // Apply stretch/flip to selected block instances if any
          const rich = AcadAdv.loadDynBlockRich(bn);
          if (rich && sel.size) {
            for (const i of sel) {
              const e = ents[i];
              if (e?.type === "LWPOLYLINE" && e.points) {
                const pts = AcadAdv.applyDynActionsToPoints(e.points, rich.actions, parts[2]);
                (e as any).points = pts;
              }
            }
            draw();
          }
          logCmd(`DYNBLOCK: "${bn}" → "${parts[2]}"`);
        }
      } else if (setDynVisibilityState(bn, parts[2])) {
        // A9: a visibility-parameter state needs no DynBlockStore record.
        logCmd(`DYNBLOCK: "${bn}" → "${parts[2]}" (visibility parameter).`);
      } else logCmd(`DYNBLOCK: unknown state. DYNBLOCK ${bn} STRETCH 100 0`);
      return;
    }
    if (cmd === "SOLIDUNION" || cmd === "SUNION") { solidBooleanSelected("union"); return; }
    if (cmd === "SOLIDSUBTRACT" || cmd === "SSUB") { solidBooleanSelected("subtract"); return; }
    if (cmd === "SOLIDINTERSECT" || cmd === "SINT") { solidBooleanSelected("intersect"); return; }
    if (cmd === "MASSPROP" || cmd === "VOLUME") {
      let vol = 0, n = 0;
      for (const i of sel) {
        const e = ents[i];
        const ring = closedPolyPoints(e);
        const h = Number((e as any)?.meta?.extrudeHeight) || 0;
        if (!ring || h <= 0) continue;
        vol += PolyBool.solidVolume({ ring, height: h });
        n++;
      }
      logCmd(n ? `MASSPROP: ${n} solid(s), volume ≈ ${vol.toFixed(3)}` : "MASSPROP: select extruded solids (EXTRUDE/BOX/CYLINDER).");
      return;
    }
    if (cmd === "XRELOAD" || cmd === "XREFRELOAD") {
      const xn = (parts[1] || "").trim();
      if (!xn) { logCmd("XRELOAD: XRELOAD <name>"); return; }
      void (async () => {
        const cached = await AcadAdv.xrefCacheGet(xn);
        if (!cached) { logCmd(`XRELOAD: no cache for "${xn}". Attach with XREF first.`); return; }
        logCmd(`XRELOAD: cache hit for "${xn}" (${cached.bytes.byteLength} bytes, path ${cached.path}). Re-attach via XREF to refresh geometry.`);
        // Re-parse from cache if possible
        try {
          const blob = new Blob([cached.bytes]);
          const file = new File([blob], cached.path || `${xn}.dwg`);
          detachXref(xn);
          // temporary attach path: reuse file picker path by reading cached file
          const r = await readCadFile(file);
          const base = xn;
          const { layers, entities } = AcadParity.prefixXrefLayers(r.doc.layers, r.doc.entities, base);
          for (const l of layers) {
            if (!doc!.layers.some((x) => x.name === l.name)) doc!.layers.push(l);
          }
          modelEnts = modelEnts.concat(entities);
          doc!.entities = modelEnts;
          modelIdx = M.buildIndex(modelEnts, modelBounds ?? { minX: 0, minY: 0, maxX: 1, maxY: 1 });
          if (layoutI < 0) { ents = modelEnts; idx = modelIdx; }
          xrefManager.add(base, cached.path);
          xrefs.push({ name: base, fileName: cached.path, layerPrefix: `XREF_${base}|`, entityCount: entities.length, attachedAt: Date.now() });
          buildLayers();
          draw();
          logCmd(`XRELOAD: reloaded "${xn}" · ${entities.length} entities from nested cache.`);
        } catch (err) {
          logCmd(`XRELOAD failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      })();
      return;
    }
    if (cmd === "XOPEN" || cmd === "XREFOPEN") {
      const list = xrefManager.list();
      if (!list.length) logCmd("XOPEN: no XREFs in registry.");
      for (const n of list) logCmd(`  ${n.name}  path=${n.path}  parent=${n.parent || "—"}  nested=[${n.nested.join(",")}]  ${n.status}`);
      return;
    }


    if (cmd === "UCS") {
      if (docUcs) ucsCmd();
      setTool("origin");
      logCmd("Specify origin of UCS <0,0,0>:");
      return;
    }
    if (cmd === "U" || cmd === "UNDO") {
      undo();
      return;
    }
    if (cmd === "REDO") {
      redo();
      return;
    }
    if (cmd === "PU" || cmd === "PURGE") {
      purgeDrawing();
      return;
    }
    if (cmd === "DATAEXTRACT" || cmd === "EATTEXT" || cmd === "DX") {
      extractEntityCsv();
      return;
    }
    if (cmd === "LANDXMLIN" || cmd === "XMLIN") {
      xmlPicker?.click();
      return;
    }
    if (cmd === "PRINT" || cmd === "PLOT") {
      openPlot();
      return;
    }
    if (cmd === "QSAVE" || cmd === "SAVE") {
      saveDxf();
      return;
    }
    if (cmd === "SAVEAS" || cmd === "SA") {
      void promptLine("Save As", "Choose output format: DXF or DWG", "DXF").then((format) => {
        const choice = (format ?? "").trim().toUpperCase().replace(/^\./, "");
        if (choice === "DXF") saveDxf();
        else if (choice === "DWG") void saveDwg();
        else if (choice) logCmd("SAVEAS cancelled: enter DXF or DWG.");
      });
      return;
    }
    if (cmd === "DWGSAVE" || cmd === "EXPORTDWG") {
      void saveDwg();
      return;
    }
    if (cmd === "DWGVERSION" || cmd === "DWGVER") {
      void chooseDwgVersion();
      return;
    }
    if (cmd === "COPYCLIP") {
      copySelection();
      return;
    }
    if (cmd === "PASTECLIP") {
      pasteClip();
      return;
    }
    if (cmd === "PASTEORIG") {
      pasteOrig();
      return;
    }
    if (cmd === "SAVEALL") {
      hooks.saveAll();
      return;
    }
    if (cmd === "CLOSE") {
      hooks.requestClose();
      return;
    }
    if (cmd === "SVGSAVE" || cmd === "EXPORTSVG") {
      exportSvg();
      logCmd("Drawing exported as SVG.");
      return;
    }
    if (cmd === "UCSVIEW" || cmd === "UCSV") { setUcs(!ucsActive); return; }
    if (cmd === "NAMEDVIEWS" || cmd === "VIEWFILE") { listNamedViews(); return; }
    if (cmd === "IMAGEATTACH" || cmd === "IATTACH") { imageAttachCmd(); return; }
    if (cmd === "IMAGELIST" || cmd === "IMGLS") { listImages(); return; }
    if (cmd === "IMAGEFOLDER" || cmd === "IMGDIR") { imageFolderCmd(); return; }
    if (cmd === "NEW") { newDrawing(); return; }
    if (cmd === "GROUP") { groupCmd(parts.slice(1)); return; }
    if (cmd === "PICKSTYLE") {
      const v = (parts[1] ?? "").trim();
      if (!v) { logCmd(`PICKSTYLE = ${groupPickOn ? 1 : 0} (1 = picking one member selects its group)`); return; }
      groupPickOn = v !== "0" && v.toUpperCase() !== "OFF";
      logCmd(`PICKSTYLE = ${groupPickOn ? 1 : 0} (1 = picking one member selects its group)`);
      return;
    }
    if (cmd === "LIMITS") { limitsCmd(parts.slice(1)); return; }
    if (cmd === "QDIM") { qdim(); return; }
    if (cmd === "DIMSPACE") { dimspaceCmd(parts.slice(1)); return; }
    if (cmd === "DIMBREAK") { dimbreakCmd(); return; }
    if (cmd === "DIMOVERRIDE" || cmd === "DOV") { dimoverrideCmd(parts.slice(1)); return; }
    if (cmd === "DIMDISASSOCIATE") { dimdisassociateCmd(); return; }
    if (cmd === "HYPERLINK") { hyperlinkCmd(parts.slice(1)); return; }
    if (cmd === "ORTHO" || cmd === "ORTHOMODE") {
      orthoOn = !orthoOn;
      updateStatus();
      draw();
      logCmd(`ORTHOMODE: <${orthoOn ? "ON" : "OFF"}>`);
      return;
    }
    if (cmd === "OSNAP") {
      // AutoCAD's -OSNAP takes a mode list ("OSNAP END,MID,CEN"), "NONE" or
      // "ALL". Bare OSNAP keeps the historical toggle, and ON/OFF say it out loud.
      const arg = (parts.slice(1).join(" ") ?? "").trim();
      const argUp = arg.toUpperCase();
      if (arg === "?" || argUp === "MODES") {
        const on = [...snapModes];
        logCmd(`OSNAP: ${snapOn ? "ON" : "OFF"} — ${on.length ? on.join(", ") : "no modes"}`);
        return;
      }
      if (!arg || argUp === "ON" || argUp === "OFF") {
        snapOn = argUp === "ON" ? true : argUp === "OFF" ? false : !snapOn;
        updateStatus();
        draw();
        logCmd(`OSNAP: <${snapOn ? "ON" : "OFF"}>`);
        return;
      }
      const modes = M.parseSnapModeList(arg);
      if (!modes) {
        logCmd(`OSNAP: "${arg}" is not a snap mode — use END, MID, CEN, NOD, QUA, INT, EXT, INS, PER, TAN, NEA, APP, PAR, GCEN, NONE or ALL.`);
        return;
      }
      snapModes.clear();
      for (const k of modes) snapModes.add(k);
      snapOn = true;
      updateStatus();
      draw();
      logCmd(`OSNAP: ${modes.length ? modes.join(", ") : "none"} (object snapping ON)`);
      return;
    }
    if (cmd === "POLAR") {
      const state = (parts[1] ?? "").toUpperCase();
      setPolarTracking(state === "ON" ? true : state === "OFF" ? false : !polarOn);
      return;
    }
    if (cmd === "DUCS") {
      const state = (parts[1] ?? "").toUpperCase();
      ducsOn = state === "ON" ? true : state === "OFF" ? false : !ducsOn;
      updateStatus();
      draw();
      logCmd(`DUCS: <${ducsOn ? "ON" : "OFF"}>`);
      return;
    }
    if (cmd === "POLARANG" || cmd === "PANG") {
      if (arg) {
        const value = Number(arg);
        if (!setPolarAngle(value)) logCmd("POLARANG: enter an angle greater than 0 and no more than 180 degrees.");
      } else {
        void promptLine("Polar Tracking Angle", "Angular increment in degrees (0 < angle <= 180)", String(polarAngle)).then((value) => {
          if (value == null || !value.trim()) return;
          const angle = Number(value);
          if (!setPolarAngle(angle)) logCmd("POLARANG: enter an angle greater than 0 and no more than 180 degrees.");
        });
      }
      return;
    }
    if (cmd === "SELECTIONCYCLING" || cmd === "SELCYCLE") { toggleSelectionCycling(); return; }
    if (cmd === "OSNAPSET" || cmd === "OSMODE") {
      openOsnapSettings();
      return;
    }
    if (cmd === "QMEASURE" || cmd === "QM") {
      setQuickMeasure(!quick);
      return;
    }
    if (cmd === "GRID") {
      showGrid = !showGrid;
      updateStatus();
      draw();
      logCmd(`GRID: <${showGrid ? "ON" : "OFF"}>`);
      return;
    }
    if (cmd === "DYN" || cmd === "DYNMODE") {
      dynOn = !dynOn;
      tools.querySelector("[data-a=dyn]")?.classList.toggle("on", dynOn);
      updateStatus();
      draw();
      logCmd(`DYNMODE: <${dynOn ? "ON" : "OFF"}>`);
      return;
    }
    if (cmd === "SNAP" || cmd === "SNAPMODE") {
      // Grid snap only — the OSNAP master (`snapOn`) is untouched.
      // Bare SNAP toggles, like the other mode commands; SNAP ON / OFF
      // sets it explicitly (same shape as the POLAR command).
      const state = (parts[1] ?? "").toUpperCase();
      setGridSnap(state === "ON" ? true : state === "OFF" ? false : !gridSnapOn);
      return;
    }
    if (cmd === "CLEANSCREEN" || cmd === "CLEAN") {
      toggleCleanScreen();
      return;
    }
    if (cmd === "OVERKILL") {
      auditDrawing(true);
      return;
    }
    if (cmd === "AUDIT") {
      auditDrawing(false);
      return;
    }
    if (cmd === "FIND") {
      void findReplace();
      return;
    }
    if (cmd === "ARRAY" || cmd === "AR") {
      arrayRect();
      return;
    }
    if (cmd === "ARRAYPOLAR" || cmd === "ARP") {
      void arrayPolar();
      return;
    }
    if (cmd === "ARRAYPATH" || cmd === "ARPATH") {
      if (!sel.size) {
        logCmd("ARRAYPATH: select objects first, then run ARRAYPATH and pick the path.");
        return;
      }
      setTool("arpath");
      logCmd("ARRAYPATH: pick the path — a LINE, polyline, ARC or CIRCLE.");
      return;
    }
    if (cmd === "DRAWORDER" || cmd === "DORD") {
      const sub = (parts[1] ?? "").toUpperCase();
      if (sub === "B" || sub === "BACK") drawOrder("back");
      else if (sub === "" || sub === "F" || sub === "FRONT" || sub === "TOP") drawOrder("front");
      else logCmd("DRAWORDER: specify Front or Back, for example DRAWORDER BACK.");
      return;
    }
    if (cmd === "VIEW" || cmd === "V") {
      viewCommand(parts.slice(1));
      return;
    }
    if (cmd === "LAYERSTATE" || cmd === "LAS" || cmd === "LAYSTATE") {
      layerStateCommand(parts.slice(1));
      return;
    }
    if (cmd === "XATTACH" || cmd === "XA" || cmd === "XOVERLAY" || cmd === "XO" || cmd === "XSTATUS" || cmd === "XST" || cmd === "XRELOAD" || cmd === "XRL" || cmd === "XUNLOAD" || cmd === "XUL" || cmd === "XDETACHN" || cmd === "XDN" || cmd === "XPATH") {
      const full = ({ XA: "XATTACH", XO: "XOVERLAY", XST: "XSTATUS", XRL: "XRELOAD", XUL: "XUNLOAD", XDN: "XDETACHN" } as Record<string, string>)[cmd] ?? cmd;
      void xrefCommand(full, parts.slice(1).join(" "));
      return;
    }
    if (cmd === "NATIVEBLOCKS" || cmd === "NBLK") {
      const a = (parts[1] ?? "").toUpperCase();
      if (a === "ON" || a === "OFF") { try { localStorage.setItem("obs.cad.nativeBlocks", a === "ON" ? "1" : "0"); } catch { /* */ } }
      logCmd(`NATIVEBLOCKS: ${nativeBlocksOn() ? "ON" : "OFF"} — ${nativeBlocksOn() ? "block references stay native when a DWG/DXF is opened (experimental)." : "block references are expanded when a file is opened (default)."} Applies to the next file you open.`);
      return;
    }
    if (cmd === "BLOCK" || cmd === "B" || cmd === "BMAKE") { void createBlockCmd(parts.slice(1)); return; }
    if (cmd === "INSERT" || cmd === "I" || cmd === "DDINSERT" || cmd === "-INSERT") { void insertBlockCmd(parts[1]); return; }
    if (cmd === "WBLOCK" || cmd === "W") { void wblockCmd(); return; }
    if (cmd === "BLOCKLIB" || cmd === "BLOCKS" || cmd === "BLIB") { void blockLibraryCmd(); return; }
    if (cmd === "SVGIMPORT" || cmd === "SVG") { tools.querySelector<HTMLInputElement>("[data-r=svgfile]")?.click(); return; }
    if (cmd === "FIELD" || cmd === "FLD") { void fieldCmd(); return; }
    if (cmd === "IMPORT" || cmd === "IMP") {
      tools.querySelector<HTMLInputElement>("[data-r=importfile]")?.click();
      return;
    }

    // ── Native-engine drafting commands ──
    if (cmd === "XLINE" || cmd === "XL") {
      setTool("xline");
      return;
    }
    if (cmd === "RAY") {
      setTool("ray");
      return;
    }
    if (cmd === "POLYGON" || cmd === "POL") {
      const n = parseInt(parts[1] ?? "", 10);
      if (Number.isInteger(n) && n >= 3 && n <= 1024) {
        polySides = n;
        logCmd(`Polygon sides: ${n}`);
      }
      setTool("polygon");
      return;
    }
    if (cmd === "SPLINE" || cmd === "SPL") {
      setTool("spline");
      return;
    }
    if (cmd === "ELLIPSE" || cmd === "EL") {
      setTool("ellipse");
      return;
    }
    if (cmd === "DONUT" || cmd === "DO") {
      setTool("donut");
      return;
    }
    if (cmd === "POINT" || cmd === "PO") {
      setTool("point");
      return;
    }
    if (cmd === "GRADIENT" || cmd === "GD") {
      const gParts = arg.trim().split(/\s+/).filter(Boolean);
      const types = ["LINEAR", "CYLINDER", "INVCYLINDER", "SPHERICAL", "HEMISPHERICAL"];
      if (!gParts.length) {
        const cur = hatchDefaults.gradient;
        logCmd(
          cur
            ? `GRADIENT: ${cur.name} ${gradientHex(cur.colors[0])} → ${gradientHex(cur.colors[1])} angle ${cur.angle}° — pick inside an enclosed area, or pick a closed polyline.`
            : `GRADIENT: no ramp set — GRADIENT <${types.join("|")}> <colour> <colour> [angle] arms one (colours as #rrggbb or a name).`,
        );
        return;
      }
      const type = gParts[0].toUpperCase();
      if (!types.includes(type)) {
        logCmd(`GRADIENT: unknown type "${gParts[0]}" — ${types.join(", ")}.`);
        return;
      }
      const c1 = parseGradientColor(gParts[1]);
      const c2 = parseGradientColor(gParts[2]);
      if (c1 == null || c2 == null) {
        logCmd("GRADIENT: give two colours, as #rrggbb or a name (red, blue, green, orange, teal, cyan, slate, white, black, sand, sky).");
        return;
      }
      const gAngle = gParts[3] != null ? Number(gParts[3]) : 0;
      if (!Number.isFinite(gAngle)) {
        logCmd("GRADIENT: the angle must be a number in degrees.");
        return;
      }
      hatchDefaults.gradient = { name: type, colors: [c1, c2], angle: gAngle };
      saveHatchDefaults();
      hatchMode = "fill";
      setTool("hatch");
      logCmd(`GRADIENT: ${type} ${gradientHex(c1)} → ${gradientHex(c2)} angle ${gAngle}° — pick inside an enclosed area, or pick a closed polyline.`);
      return;
    }
    if (cmd === "HATCH" || cmd === "H" || cmd === "BHATCH") {
      // Optional presets: HATCH <pattern> [scale] [angle] — agent/CLI friendly;
      // plain HATCH opens the pattern panel and starts the pick.
      const argParts = arg.trim().split(/\s+/).filter(Boolean);
      if (argParts.length) {
        const p = argParts[0].toUpperCase();
        if (p === "PANEL") {
          void showHatchPalette();
          setTool("hatch");
          return;
        }
        if (p === "REMOVE") {
          hatchEditCmd("REMOVE");
          return;
        }
        if (p === "ISLAND") {
          const want = (argParts[1] ?? "").toLowerCase();
          if (!want) {
            logCmd(`HATCH: island detection is ${hatchDefaults.island} — HATCH ISLAND NORMAL | OUTER | IGNORE sets it (NORMAL alternates the fill, OUTER stops at the first island, IGNORE fills over them).`);
            return;
          }
          if (!isIslandStyle(want)) {
            logCmd(`HATCH: island style must be NORMAL, OUTER or IGNORE, not "${argParts[1]}".`);
            return;
          }
          hatchDefaults.island = want;
          saveHatchDefaults();
          logCmd(`HATCH: island detection ${want}.`);
          return;
        }
        if (!isKnownHatchPattern(p)) {
          logCmd(`HATCH: unknown pattern "${argParts[0]}" — patterns: ${HATCH_PATTERN_NAMES.join(", ")}.`);
          return;
        }
        hatchDefaults.pattern = p;
        // A pattern is not a ramp: choosing one goes back to pattern fill.
        hatchDefaults.gradient = undefined;
        if (argParts[1] != null) {
          const s = Number(argParts[1]);
          if (!(s > 0)) {
            logCmd("HATCH: the scale must be a positive number.");
            return;
          }
          hatchDefaults.scale = s;
        }
        if (argParts[2] != null) {
          const a = Number(argParts[2]);
          if (!Number.isFinite(a)) {
            logCmd("HATCH: the angle must be a number in degrees.");
            return;
          }
          hatchDefaults.angle = a;
        }
        saveHatchDefaults();
        hatchMode = "fill";
        setTool("hatch");
        logCmd(`HATCH: ${hatchLabel()} — pick inside an enclosed area, or pick a closed polyline.`);
        return;
      }
      void showHatchPalette();
      hatchMode = "fill";
      setTool("hatch");
      return;
    }
    if (cmd === "BOUNDARY" || cmd === "BPOLY") {
      hatchMode = "boundary";
      setTool("hatch");
      logCmd("BOUNDARY: pick a point inside an enclosed area — its outline becomes a closed polyline (Esc ends).");
      return;
    }
    if (cmd === "HATCHEDIT" || cmd === "HE") {
      hatchEditCmd(arg.trim().toUpperCase() || undefined);
      return;
    }
    if (cmd === "WIPEOUT" || cmd === "WI" || cmd === "WIPE") {
      setTool("wipeout");
      return;
    }
    if (cmd === "TRIM" || cmd === "TR") {
      setTool("trim");
      return;
    }
    if (cmd === "EXTEND" || cmd === "EX") {
      setTool("extend");
      return;
    }
    if (cmd === "BREAK" || cmd === "BR") {
      setTool("break");
      return;
    }
    if (cmd === "FILLET" || cmd === "F") {
      const ri = parts.indexOf("R") >= 0 ? parts.indexOf("R") : parts.indexOf("RADIUS");
      const rv = ri >= 0 ? parseFloat(parts[ri + 1] ?? "") : NaN;
      if (Number.isFinite(rv) && rv >= 0) applyFilletRadius(rv);
      else if (parts.length === 2 && Number.isFinite(parseFloat(parts[1]))) applyFilletRadius(Math.abs(parseFloat(parts[1])));
      if (parts.some((p) => p.toUpperCase() === "NOTRIM")) trimMode = false;
      else if (parts.some((p) => p.toUpperCase() === "TRIM")) trimMode = true;
      setTool("fillet");
      return;
    }
    if (cmd === "CHAMFER" || cmd === "CHA") {
      const nums = parts.slice(1).map(parseFloat).filter((v) => Number.isFinite(v) && v > 0);
      if (nums.length >= 2) applyChamferDistances(nums[0], nums[1]);
      else if (nums.length === 1) applyChamferDistances(nums[0], nums[0]);
      if (parts.some((p) => p.toUpperCase() === "NOTRIM")) trimMode = false;
      else if (parts.some((p) => p.toUpperCase() === "TRIM")) trimMode = true;
      setTool("chamfer");
      return;
    }
    if (cmd === "JOIN" || cmd === "J") {
      setTool("join");
      return;
    }
    if (cmd === "EXPLODE" || cmd === "X") {
      explodeSelection();
      return;
    }
    if (cmd === "STRETCH" || cmd === "S") {
      setTool("stretch");
      return;
    }
    if (cmd === "FENCE" || cmd === "FE") {
      setTool("fence");
      return;
    }
    if (cmd === "LASSO" || cmd === "LSO") {
      setTool("lasso");
      return;
    }
    if (cmd === "ALIGN" || cmd === "AL") {
      setTool("align");
      return;
    }
    if (cmd === "MATCHLAYER" || cmd === "ML") {
      setTool("matchlayer");
      return;
    }
    // AutoCAD system variables typed bare — DIMTOL 1, DIMTP 5, DIMTM 2 … — edit
    // the current style exactly like DIMSTYLE SET <style> <field> <value>, so
    // the form he knows from AutoCAD works here too.
    const dimSysVar: Record<string, string> = {
      DIMTOL: "DIMTOL", DIMLIM: "DIMLIM", DIMTP: "DIMTP", DIMTM: "DIMTM",
      DIMDEC: "PR", DIMTXT: "TH", DIMASZ: "AR", DIMLFAC: "LF", DIMCLRD: "COLOR",
      DIMPOST: "SUF", DIMEXO: "EXO", DIMEXE: "EXE", DIMGAP: "GAP",
      DIMALT: "DIMALT", DIMALTU: "DIMALTU", DIMALTF: "DIMALTF", DIMALTD: "DIMALTD",
    };
    // A dimension variable on its own reports that field, and with a value it
    // sets it: DIMBLK asks what the arrowheads are, DIMBLK DOT changes them.
    // The words come from the same field list the DIMSTYLE SET confirmation
    // prints, so the two can never disagree.
    const dimVar = stepDimVariable(cmd, parts.slice(1), dimStyleList.length ? currentDimStyle() : null);
    if (dimVar) {
      if (dimVar.kind === "set") { dimStyleCmd(dimVar.args); return; }
      logCmd(dimVar.text);
      return;
    }
    if (dimSysVar[cmd]) {
      const args = parts.slice(1);
      if (!args.length) { dimStyleCmd([currentDimStyleName]); return; }
      dimStyleCmd(["SET", currentDimStyleName, dimSysVar[cmd], ...args]);
      return;
    }
    if (cmd === "DIMSTYLE" || cmd === "D" || cmd === "DST" || cmd === "DSTYLE") {
      // Bare DIMSTYLE opens the manager, as it always has. With arguments it is
      // AutoCAD's -DIMSTYLE: list the styles, make one current, or edit a field.
      const args = parts.slice(1);
      if (!args.length) {
        openDimStyleManager();
        // Keep the -DIMSTYLE prompt open: the rest of a line typed at speed
        // arrives after this one, and it belongs to DIMSTYLE, not to a command.
        pendingDimStyle = [];
        logCmd("DIMSTYLE: ? to list, a style name to make it current, or SET <style> <field> <value>.", true);
        return;
      }
      // A half-typed argument list asks for the rest instead of failing.
      const step = dimStyleArgsStep(args);
      if (step.kind === "owe") { pendingDimStyle = step.args; logCmd(step.prompt, true); return; }
      dimStyleCmd(args);
      return;
    }
    if (cmd === "DIMUPDATE" || cmd === "DIMUPD") {
      if (!sel.size) { logCmd("DIMUPDATE: select dimension geometry first, then run DIMUPDATE."); return; }
      const ids = new Set<string>();
      for (const i of sel) { const d = ents[i]?.meta?.dimId; if (d) ids.add(d); }
      if (!ids.size) { logCmd("DIMUPDATE: no associative dimensions in the selection."); return; }
      const targets = [...ids].map((id) => dimRecords.get(id)!).filter(Boolean);
      if (!targets.length) { logCmd("DIMUPDATE: selected dimension ids have no records (pre-system dimension?)."); return; }
      const st = currentDimStyle();
      const converted = targets.map((r) => (r.styleName === st.name ? r : { ...r, styleName: st.name }));
      for (const rec of converted) dimRecords.set(rec.id, rec);
      const batch = DIM.restyleBatch(converted, new Map(dimStyleList.map((s) => [s.name, s])), ents, (r, s) => dimLabelFor(r, s));
      if (batch.before.length) { commitReplace(batch.before, batch.after); logCmd(`DIMUPDATE: ${converted.length} dimension(s) re-rendered with style "${st.name}".`); }
      return;
    }
    if (cmd === "DETAILCATALOG" || cmd === "DETCAT") {
      // The components are real line art; they land as ordinary entities so
      // they select, move, plot and save like anything else drawn here.
      if (!doc) { logCmd("DETAILCATALOG: no drawing open."); return; }
      const c = view ? { x: view.cx, y: view.cy } : { x: 0, y: 0 };
      const built = buildDetailCatalog({ x: c.x, y: c.y }, { layer: currentLayer });
      if (!built.entities.length) { logCmd("DETAILCATALOG: the component library is empty."); return; }
      addEntities(built.entities);
      // The components land at real size around the view centre, which is far
      // larger than the blank drawing's frame of reference: without a fit the
      // user sees one giant label with the geometry off the edge, and the
      // feature looks broken though it worked. Fit them the way ZOOM EXTENTS
      // does, so placing is enough on its own.
      const fitted = fitExtents();
      logCmd(
        `DETAILCATALOG: ${built.placements.length} component(s) placed on layer ${currentLayer} ` +
        `(${built.lines} line(s), ${built.labels} label(s))` +
        (fitted === null ? "." : " — zoomed to fit."),
      );
      scheduleSessionSave();
      return;
    }
    if (cmd === "DIMALIGNED" || cmd === "DAL") { setTool("dim"); return; }
    if (cmd === "DIMLINEAR" || cmd === "DLI") { setTool("dimlinear"); return; }
    if (cmd === "DIMANGULAR" || cmd === "DAN" || cmd === "DIMANG") {
      setTool("dimang");
      return;
    }
    if (cmd === "DIMARC" || cmd === "DAR") {
      setTool("dimarc");
      return;
    }
    if (cmd === "DIMDIAMETER" || cmd === "DDI" || cmd === "DIMDIA") {
      setTool("dimdia");
      return;
    }
    if (cmd === "DIMRADIUS" || cmd === "DIMRAD" || cmd === "DRA") {
      setTool("radius");
      return;
    }
    if (cmd === "DIMCENTER" || cmd === "DCE") {
      setTool("dimcenter");
      return;
    }
    if (cmd === "DIMORDINATE" || cmd === "DIMORD" || cmd === "DOR") {
      setTool("dimord");
      return;
    }
    if (cmd === "DIMCONTINUE" || cmd === "DCO" || cmd === "DIMCONT") {
      setTool("dimcont");
      return;
    }
    if (cmd === "DIMBASELINE" || cmd === "DBA" || cmd === "DIMBASE") {
      setTool("dimbase");
      return;
    }
    if (cmd === "TABLE" || cmd === "TB") {
      const r0 = parseInt(parts[1] ?? "", 10),
        c0 = parseInt(parts[2] ?? "", 10);
      if (Number.isInteger(r0) && Number.isInteger(c0) && r0 > 0 && c0 > 0 && r0 <= 50 && c0 <= 50) {
        tableDims = { rows: r0, cols: c0 };
        logCmd(`Next table: ${r0} rows × ${c0} columns.`);
      }
      setTool("table");
      return;
    }

    /* ── 2D-7: editable TABLE commands ── */
    if (cmd === "TABLEEDIT" || cmd === "TEDIT") {
      const sel = selectedTable();
      if (!sel) {
        logCmd("TABLEEDIT: select a table first (or draw one — TABLEEDIT needs exactly one table when nothing is selected).");
        return;
      }
      const r = parseInt(parts[1] ?? "", 10), c = parseInt(parts[2] ?? "", 10);
      if (!Number.isInteger(r) || !Number.isInteger(c) || r < 1 || c < 1 || r > sel.entity.rowHeights.length || c > sel.entity.colWidths.length) {
        logCmd(`TABLEEDIT: specify a cell, e.g. TABLEEDIT 1 2 New text — this table is ${sel.entity.rowHeights.length} rows × ${sel.entity.colWidths.length} columns.`);
        return;
      }
      const text = parts.slice(3).join(" ");
      if (text) {
        commitModify([sel.entity], [setCellText(sel.entity, r - 1, c - 1, text)]);
        logCmd(`TABLEEDIT: cell ${r},${c} updated.`);
        draw();
      } else {
        promptTableCellEdit(sel.index, r - 1, c - 1);
      }
      return;
    }
    if (cmd === "TABLEADDROW" || cmd === "TABLEDELROW" || cmd === "TABLEADDCOL" || cmd === "TABLEDELCOL") {
      const sel = selectedTable();
      if (!sel) {
        logCmd(`${cmd}: ${domT("select a table first (or draw one — this command needs exactly one table when nothing is selected).")}`);
        return;
      }
      const isRow = cmd.endsWith("ROW");
      const count = isRow ? sel.entity.rowHeights.length : sel.entity.colWidths.length;
      const n = parseInt(parts[1] ?? "", 10);
      try {
        if (cmd === "TABLEADDROW") {
          // TABLEADDROW [n] inserts a row AFTER row n (default: at the end).
          const at = Number.isInteger(n) ? Math.max(0, Math.min(n, count)) : count;
          commitModify([sel.entity], [insertTableRow(sel.entity, at)]);
          logCmd(`TABLEADDROW: row inserted at ${at + 1} — ${count + 1} rows now.`);
        } else if (cmd === "TABLEDELROW") {
          const at = Number.isInteger(n) ? n - 1 : count - 1;
          const next = deleteTableRow(sel.entity, at);
          if (!next) { logCmd("TABLEDELROW: cannot delete the last row."); return; }
          commitModify([sel.entity], [next]);
          logCmd(`TABLEDELROW: row ${at + 1} deleted — ${count - 1} rows now.`);
        } else if (cmd === "TABLEADDCOL") {
          const at = Number.isInteger(n) ? Math.max(0, Math.min(n, count)) : count;
          commitModify([sel.entity], [insertTableColumn(sel.entity, at)]);
          logCmd(`TABLEADDCOL: column inserted at ${at + 1} — ${count + 1} columns now.`);
        } else {
          const at = Number.isInteger(n) ? n - 1 : count - 1;
          const next = deleteTableColumn(sel.entity, at);
          if (!next) { logCmd("TABLEDELCOL: cannot delete the last column."); return; }
          commitModify([sel.entity], [next]);
          logCmd(`TABLEDELCOL: column ${at + 1} deleted — ${count - 1} columns now.`);
        }
      } catch (err) {
        logCmd(`${cmd}: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
      draw();
      return;
    }
    if (cmd === "TABLESTYLE") {
      const sel = selectedTable();
      if (!sel) {
        logCmd("TABLESTYLE: select a table first (or draw one — this command needs exactly one table when nothing is selected).");
        return;
      }
      const heightArg = parseFloat(parts[1] ?? "");
      const headerArg = (parts[2] ?? "").toUpperCase();
      if (Number.isFinite(heightArg) && heightArg > 0) {
        const next: Extract<DxfEntity, { type: "TABLE" }> = { ...sel.entity, textHeight: heightArg };
        if (headerArg === "HEADER") next.headerRow = true;
        else if (headerArg === "NOHEADER") delete next.headerRow;
        commitModify([sel.entity], [next]);
        logCmd(`TABLESTYLE: text height ${fmt(heightArg)}${headerArg === "HEADER" ? ", header row on" : headerArg === "NOHEADER" ? ", header row off" : ""}.`);
        draw();
        return;
      }
      // No height on the command line: prompt for it, then for the header row.
      void promptLine("Table Style", "Text height", String(tableTextHeight(sel.entity))).then((s) => {
        const h = parseFloat(s ?? "");
        if (!Number.isFinite(h) || h <= 0) {
          logCmd("TABLESTYLE: text height unchanged.");
          return;
        }
        void pickFromList(
          "Table Style",
          "Header row",
          [
            { value: "yes", label: "First row is a header (bold + shaded)" },
            { value: "no", label: "No header row" },
          ],
          sel.entity.headerRow ? "yes" : "no",
        ).then((v) => {
          const ent = ents[sel.index];
          if (!ent || ent.type !== "TABLE") return;
          const next: Extract<DxfEntity, { type: "TABLE" }> = { ...ent, textHeight: h };
          if (v === "yes") next.headerRow = true;
          else delete next.headerRow;
          commitModify([ent], [next]);
          logCmd(`TABLESTYLE: text height ${fmt(h)}${v === "yes" ? ", header row on" : ", header row off"}.`);
          draw();
        });
      });
      return;
    }

    /* ── drawing workspace expansion pack: LENGTHEN / DIVIDE / MEASURE / DDEDIT / LAYER tools /
          MLEADER / QSELECT / PEDIT / CAL ── */
    if (cmd === "LEN" || cmd === "LENGTHEN") {
      setTool("lengthen");
      const lower = parts.slice(1).map((s) => s.toUpperCase());
      const nums = parts.slice(1).map(parseFloat).filter((v) => Number.isFinite(v));
      if (lower.includes("D") || lower.includes("DELTA")) {
        if (pick && nums.length) {
          pick.lenMode = "delta";
          pick.lenVal = nums[0];
          logCmd(`LENGTHEN: delta = ${fmt(nums[0])}. Select an object:`);
        } else logCmd("LENGTHEN: specify a delta, e.g. LENGTHEN D 5.");
      } else if (nums.length && pick) {
        pick.lenMode = "total";
        pick.lenVal = Math.abs(nums[0]);
        logCmd(`LENGTHEN: total length = ${fmt(pick.lenVal)}. Select an object:`);
      }
      return;
    }
    if (cmd === "DIV" || cmd === "DIVIDE") {
      setTool("divide");
      return;
    }
    if (cmd === "ME" || cmd === "MEASURE") {
      setTool("measure");
      return;
    }
    if (cmd === "ED" || cmd === "DDEDIT" || cmd === "TEXTEDIT") {
      setTool("ddedit");
      return;
    }
    if (cmd === "LAYUNISO") {
      if (preIsoHidden) {
        hidden.clear();
        for (const l of preIsoHidden) hidden.add(l);
        preIsoHidden = null;
        logCmd("LAYUNISO: layer visibility restored.");
        draw();
      } else logCmd("LAYUNISO: no LAYISO snapshot to restore.");
      return;
    }
    if (cmd === "LAYISO" || cmd === "LAYISOLATE" || cmd === "LAYOFF" || cmd === "LAYLCK" || cmd === "LAYUNLCK" || cmd === "LAYUNLOCK") {
      setTool(cmd === "LAYISO" || cmd === "LAYISOLATE" ? "layiso" : cmd === "LAYOFF" ? "layoff" : cmd === "LAYLCK" ? "laylck" : "layunlck");
      return;
    }
    // Object-level visibility (same engine as the right-click menu's Hide /
    // Isolate / Show All): hidden objects are skipped by rendering, picking
    // and snapping; ENDISOLATE restores everything.
    if (cmd === "HIDEOBJECTS" || cmd === "HIDEOBJ") {
      hideCadSelection(false);
      return;
    }
    if (cmd === "ISOLATEOBJECTS" || cmd === "ISOLATE") {
      hideCadSelection(true);
      return;
    }
    if (cmd === "ENDISOLATE" || cmd === "UNISOLATE" || cmd === "SHOWALL") {
      showAllCadObjects();
      return;
    }
    if (cmd === "MLD" || cmd === "MLEADER" || cmd === "LE" || cmd === "LEADER") {
      setTool("mleader");
      return;
    }
    if (cmd === "QSELECT" || cmd === "QSI") {
      const what = (parts[1] ?? "").toUpperCase();
      const val = parts.slice(2).join(" ").trim();
      // A18: bare QSELECT opens the dialog (type + property + operator +
      // include / exclude / append). The command-line form below is unchanged.
      if (!what) {
        openQSelectDialog();
        return;
      }
      const all = ents.map((_, i) => i).filter((i) => visible(ents[i]));
      const colorKey = (e: DxfEntity): string => e.rgb != null
        ? `rgb:${(e.rgb & 0xffffff).toString(16).padStart(6, "0")}`
        : e.color != null ? `aci:${e.color}` : "bylayer";
      let ids: number[] = [];
      if (what === "ALL") ids = all;
      else if (what === "TYPE" && val) ids = all.filter((i) => ents[i].type === val.toUpperCase());
      else if (what === "LAYER" && val) ids = all.filter((i) => ents[i].layer.toLowerCase() === val.toLowerCase());
      else if (what === "COLOR" && val) {
        const key = /^#?[0-9a-f]{6}$/i.test(val) ? `rgb:${val.replace(/^#/, "").toLowerCase()}`
          : /^(bylayer|default)$/i.test(val) ? "bylayer" : `aci:${Number(val)}`;
        ids = all.filter((i) => colorKey(ents[i]) === key);
      } else if (what === "LINETYPE" && val) {
        const key = val.toUpperCase();
        ids = all.filter((i) => (ents[i].lineType ?? "BYLAYER").toUpperCase() === key);
      } else if (what === "LINEWEIGHT" && val) {
        if (/^(bylayer|default)$/i.test(val)) ids = all.filter((i) => ents[i].lineweight == null);
        else {
          const weight = Number(val);
          if (Number.isFinite(weight) && weight >= 0) ids = all.filter((i) => ents[i].lineweight != null && Math.abs(ents[i].lineweight - weight) < 0.001);
        }
      } else if (what === "TEXT" && val) {
        const q = val.toLowerCase();
        ids = all.filter((i) => ents[i].type === "TEXT" && ents[i].value.toLowerCase().includes(q));
      }
      if (["ALL", "TYPE", "LAYER", "COLOR", "LINETYPE", "LINEWEIGHT", "TEXT"].includes(what) && (what === "ALL" || !!val)) {
        setSel(ids);
        logCmd(`QSELECT ${what}${val ? " " + val : ""}: ${ids.length} object(s) selected.`);
      } else logCmd("QSELECT: use ALL · TYPE <entity> · LAYER <name> · COLOR <ACI|#RRGGBB|BYLAYER> · LINETYPE <name|BYLAYER> · LINEWEIGHT <mm|BYLAYER> · TEXT <contains>.");
      return;
    }
    if (cmd === "FILTER") {
      const rest = arg.trim();
      if (/^(clear|none|off|reset)$/i.test(rest)) {
        typeFilter = new Set();
        propFilter = null;
        for (const i of [...sel]) {
          if (!ents[i]) sel.delete(i);
        }
        logCmd("FILTER: selection filter cleared — every object type is selectable again.");
        updateStatus();
        draw();
      } else if (/^save\b/i.test(rest)) {
        const nm = rest.slice(4).trim();
        if (nm) saveNamedFilter(nm, typeFilter, propFilter);
        else logCmd("FILTER: use FILTER SAVE <name> to save the current filter under a name.");
      } else if (rest) {
        // A18: FILTER <name> applies a named filter; anything else opens the dialog.
        const f = namedFilters.get(rest);
        if (f) {
          applyFilterState(new Set(f.types), f.tree);
          const n = Sel18.countFilterCriteria(f.tree);
          logCmd(`FILTER: applied named filter "${f.name}" (${f.types.length ? f.types.join(", ") : "all types"}${n ? ` + ${n} criteri${n === 1 ? "on" : "a"}` : ""}).`);
        } else {
          logCmd(`FILTER: no named filter "${rest}" — opening the filter dialog.`);
          openTypeFilterDialog();
        }
      } else {
        openTypeFilterDialog();
      }
      return;
    }
    if (cmd === "PREVIOUS" || cmd === "PREV" || (cmd === "SELECT" && (parts[1] ?? "").toUpperCase() === "PREVIOUS")) {
      restorePreviousSelection();
      return;
    }
    if (cmd === "SELECTSIMILAR" || cmd === "SELSIM") {
      const src = [...sel].map((i) => ents[i]).filter((e): e is DxfEntity => !!e);
      if (!src.length) {
        logCmd("SELECTSIMILAR: select one or more source objects first.");
        return;
      }
      const mode = (parts[1] ?? "").toUpperCase();
      if (mode && !["TYPE", "LAYER", "COLOR", "LINETYPE", "LINEWEIGHT"].includes(mode)) {
        logCmd("SELECTSIMILAR: use TYPE · LAYER · COLOR · LINETYPE · LINEWEIGHT (or omit the option for type + layer).");
        return;
      }
      const colorKey = (e: DxfEntity): string => e.rgb != null
        ? `rgb:${(e.rgb & 0xffffff).toString(16).padStart(6, "0")}`
        : e.color != null ? `aci:${e.color}` : "bylayer";
      const matches = (e: DxfEntity, candidate: DxfEntity): boolean => {
        if (mode === "TYPE") return e.type === candidate.type;
        if (mode === "LAYER") return e.layer === candidate.layer;
        if (mode === "COLOR") return colorKey(e) === colorKey(candidate);
        if (mode === "LINETYPE") return (e.lineType ?? "BYLAYER").toUpperCase() === (candidate.lineType ?? "BYLAYER").toUpperCase();
        if (mode === "LINEWEIGHT") return (e.lineweight ?? null) === (candidate.lineweight ?? null);
        return e.type === candidate.type && e.layer === candidate.layer;
      };
      const ids = ents.map((e, i) => ({ e, i })).filter(({ e }) => visible(e) && src.some((candidate) => matches(e, candidate))).map(({ i }) => i);
      setSel(ids);
      logCmd(`SELECTSIMILAR${mode ? " " + mode : ""}: ${ids.length} object(s) selected.`);
      return;
    }
    /* ── LibreDWG utility belt on the command line (same paths as the ribbon groups) ── */
    if (cmd === "DWGOPEN") {
      const kind = (parts[1] ?? "").toUpperCase() === "DXF" ? ".dxf" : (parts[1] ?? "").toUpperCase() === "DWG" ? ".dwg" : ".dwg,.dxf";
      void import("./libredwg-toolkit").then((m) => {
        const input = document.createElement("input");
        input.type = "file";
        input.multiple = true;
        input.accept = kind;
        input.onchange = () => { if (input.files?.length) void m.openDrawingFiles(input.files); };
        input.click();
      });
      return;
    }
    if (cmd === "PDFTODWG" || cmd === "PDFDWG" || cmd === "PDF2DWGFILE") {
      void import("./pdf-to-dwg").then((m) => m.openPdfToDwg());
      return;
    }
    if (cmd === "PDFIN" || cmd === "PDFIMPORT" || cmd === "PDF2DWG") {
      const pg = Number(parts[1]);
      if (parts.length > 1 && Number.isFinite(pg) && pg >= 1) {
        // PDFIN N — convert page N of the picked PDF.
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".pdf";
        input.onchange = () => { const f = input.files?.[0]; if (f) void importPdfAsDrawing(f, Math.floor(pg)); };
        input.click();
      } else {
        openPdfImportPicker();
      }
      return;
    }
    if (cmd === "DWGJSONIMP" || cmd === "JSONDUMP") {
      void import("./libredwg-toolkit").then((m) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".json";
        input.onchange = () => { const f = input.files?.[0]; if (f) void m.importJsonDumpFile(f); };
        input.click();
      });
      return;
    }
    if (cmd === "DWGREWRITE" || cmd === "SAVETODXF") { void import("../modules/drawings/dwg-engine").then((m) => m.exportActiveDxf()); return; }
    if (cmd === "DWG2JSON") { void import("./libredwg-toolkit").then((m) => m.exportDwgJson()); return; }
    if (cmd === "DWG2SVG") { void import("./libredwg-toolkit").then((m) => m.exportDwgSvg()); return; }
    if (cmd === "DWG2GEOJSON") { void import("./libredwg-toolkit").then((m) => m.exportDwgGeoJson()); return; }
    if (cmd === "DWG2PS") { void import("./libredwg-toolkit").then((m) => m.exportDwgPs()); return; }
    if (cmd === "DWGAUDIT") { void import("./libredwg-toolkit").then((m) => m.auditDialog()); return; }
    if (cmd === "DWGTABLES") { void import("./libredwg-toolkit").then((m) => void m.tablesDialog()); return; }
    if (cmd === "DWGCENSUS") { void import("./libredwg-toolkit").then((m) => m.censusDialog()); return; }
    if (cmd === "DWGTHUMB" || cmd === "DWGBMP") { void import("./libredwg-toolkit").then((m) => void m.thumbnailDialog()); return; }
    if (cmd === "PE" || cmd === "PEDIT") {
      const sub = (parts[1] ?? "").toUpperCase();
      const targets = [...sel].map((i) => ents[i]).filter((e): e is DxfEntity => !!e);
      const polys = targets.filter((e): e is Extract<DxfEntity, { type: "LWPOLYLINE" }> => e.type === "LWPOLYLINE");
      if (!targets.length) {
        logCmd("PEDIT: select polyline(s) first, then PEDIT J (join) | C (close) | O (open) | R (reverse).");
        return;
      }
      if (sub === "J" || sub === "JOIN") {
        const merged = X.chainPolyline(targets);
        if (!merged) logCmd(`PEDIT: ${targets.length} object(s) do not form a connected chain (LINE / open LWPOLYLINE only).`);
        else {
          commitReplace(targets, [merged]);
          logCmd(`PEDIT: ${targets.length} object(s) joined into 1 polyline.`);
          draw();
        }
      } else if (sub === "C" || sub === "CLOSE") {
        const open = polys.filter((e) => !e.closed);
        if (!open.length) logCmd("PEDIT: no open polyline in the selection.");
        else {
          // A7: closing is bookkeeping, not just a flag — the closing
          // edge's bulge is forced to 0 and its widths continue last→first.
          commitModify(open, open.map((e) => Poly.withClosed(e, true)));
          logCmd(`PEDIT: ${open.length} polyline(s) closed.`);
          draw();
        }
      } else if (sub === "O" || sub === "OPEN") {
        const closed = polys.filter((e) => !!e.closed);
        if (!closed.length) logCmd("PEDIT: no closed polyline in the selection.");
        else {
          commitModify(closed, closed.map((e) => Poly.withClosed(e, false)));
          logCmd(`PEDIT: ${closed.length} polyline(s) opened.`);
          draw();
        }
      } else if (sub === "R" || sub === "REVERSE") {
        if (!polys.length) logCmd("PEDIT: no polyline in the selection.");
        else {
          // A7: reversing points alone leaves the bulge/width arrays
          // aligned to the old direction — a bulged segment would arc
          // the wrong way.
          commitModify(polys, polys.map((e) => Poly.reversePolylineEntity(e)));
          logCmd(`PEDIT: ${polys.length} polyline(s) reversed.`);
          draw();
        }
      } else if (sub === "W" || sub === "WIDTH") {
        // A7: PEDIT W <width> sets the constant width of the whole
        // polyline (per-vertex widths are dropped); without a number it
        // asks for one.
        const apply = (w: number): void => {
          if (!polys.length) { logCmd("PEDIT: no polyline in the selection."); return; }
          if (!Number.isFinite(w) || w < 0) { logCmd("PEDIT: width must be zero or greater."); return; }
          commitModify(polys, polys.map((e) => Poly.withConstantWidth(e, w)));
          logCmd(`PEDIT: ${polys.length} polyline(s) set to width ${fmt(w)}.`);
          draw();
        };
        const wArg = Number(parts[2]);
        if (Number.isFinite(wArg)) apply(wArg);
        else {
          pendingNumeric = (v) => apply(v);
          logCmd("PEDIT: specify the polyline width:");
          showAcadPrompt();
        }
      } else logCmd("PEDIT options: J (join selection) · C (close) · O (open) · R (reverse) · W <width>.");
      return;
    }
    /* ── Parametric tab — one-shot geometric + dimensional constraints ── */
    if (cmd === "AUTOCONSTRAIN" || cmd === "ACON") { runAutoConstrain(); return; }
    if (cmd === "CONSTRAINTBAR" || cmd === "CONBAR") { toggleConBar(); return; }
    if (cmd === "DELCONSTRAINT" || cmd === "DELCON") { unfixAll(); return; }
    if (cmd === "ATTDEF" || cmd === "ATT") {
      const sub = (parts[1] ?? "").toUpperCase();
      if (sub === "LIST" || sub === "") {
        logCmd(pendingAttdefs.length ? `ATTDEF: ${pendingAttdefs.length} waiting for the next BLOCK: ${pendingAttdefs.map((a) => `${a.tag}@${fmt(a.position.x)},${fmt(a.position.y)}`).join("; ")}` : "ATTDEF: none waiting. Usage: ATTDEF <tag> <x,y> [height] [default text]");
        return;
      }
      if (sub === "CLEAR") { const n = pendingAttdefs.length; pendingAttdefs = []; logCmd(`ATTDEF: discarded ${n} waiting definition(s).`); return; }
      try {
        const a = BE.parseAttdefArgs(parts.slice(1), currentLayer);
        pendingAttdefs = pendingAttdefs.filter((x) => x.tag !== a.tag).concat(a);
        logCmd(`ATTDEF: "${a.tag}" at ${fmt(a.position.x)},${fmt(a.position.y)} height ${fmt(a.height)}${a.defaultValue ? ` default "${a.defaultValue}"` : ""} — will be stored by the next BLOCK (${pendingAttdefs.length} waiting).`);
      } catch (err) { logCmd(`ATTDEF: ${(err as Error).message}`); }
      return;
    }
    if (cmd === "GCSOLVE" || cmd === "SOLVE") { runSolveRelations(); return; }
    if (cmd === "GCADD") { addRelationFromSelection(parts.slice(1)); return; }
    if (cmd === "GCLIST" || cmd === "GCSTATUS") { listRelations(); return; }
    if (cmd === "GCDEL") {
      const k = parseInt(parts[1] ?? "", 10);
      if (!Number.isInteger(k) || k < 1 || k > relations.length) { logCmd(`GCDEL: give a constraint number between 1 and ${relations.length} (see GCLIST).`); return; }
      const [gone] = relations.splice(k - 1, 1);
      logCmd(`GCDEL: removed #${k} ${gone?.kind ?? ""}; ${relations.length} constraint(s) remain (numbers shift down). Geometry unchanged.`);
      return;
    }
    if (cmd === "GCCLEAR") { const n = relations.length; relations.length = 0; logCmd(`GCCLEAR: forgot ${n} recorded constraint(s); geometry unchanged.`); return; }
    if (cmd === "FIX" || cmd === "CONSTRAINTFIX") { setTool("confix"); return; }
    if (cmd === "UNFIX" || cmd === "CONSTRAINTUNFIX") { setTool("confix"); return; }
    if (cmd === "HORIZONTAL") { startConstraint("horizontal"); return; }
    if (cmd === "VERTICAL") { startConstraint("vertical"); return; }
    if (cmd === "PERPENDICULAR" || cmd === "PERP") { startConstraint("perpendicular"); return; }
    if (cmd === "PARALLEL" || cmd === "PAR") { startConstraint("parallel"); return; }
    if (cmd === "TANGENT" || cmd === "TAN") { startConstraint("tangent"); return; }
    if (cmd === "CONCENTRIC" || cmd === "CENC") { startConstraint("concentric"); return; }
    if (cmd === "COINCIDENT" || cmd === "COINC") { startConstraint("coincident"); return; }
    if (cmd === "SYMMETRIC" || cmd === "SYM") { startConstraint("symmetric"); return; }
    if (cmd === "EQUAL" || cmd === "EQ") { startConstraint("equal"); return; }
    if (cmd === "DCLINEAR" || cmd === "DCLIN") { startConstraint("dclinear"); return; }
    if (cmd === "DCRADIUS" || cmd === "DCRAD") { startConstraint("dcradius"); return; }
    if (cmd === "DCDIAMETER" || cmd === "DCDIA") { startConstraint("dcdiameter"); return; }
    if (cmd === "DCANGULAR" || cmd === "DCANG") { startConstraint("dcangular"); return; }
    /* ── Express Tools tab ── */
    if (cmd === "TXT2MTXT" || cmd === "TXT2MTEXT") { setTool("txt2mtxt"); return; }
    if (cmd === "EXPLODETEXT" || cmd === "XTEXT") { setTool("explodetext"); return; }
    if (cmd === "TEXTFIT" || cmd === "TFIT") { setTool("textfit"); return; }
    if (cmd === "ARCTEXT" || cmd === "ARCALIGNEDTEXT") { setTool("arctext"); return; }
    if (cmd === "TEXTMASK" || cmd === "TMASK") { setTool("textmask"); return; }
    if (cmd === "FLATTEN" || cmd === "FLAT") { runFlatten(); return; }

    /* ── 2D critical gaps pack ── */
    if (cmd === "CENTERMARK" || cmd === "CMARK") {
      if (!doc) { logCmd("CENTERMARK: no drawing."); return; }
      const idxs = [...sel];
      const src = idxs.length ? idxs : ents.map((_, i) => i);
      const add: DxfEntity[] = [];
      for (const i of src) {
        const e = ents[i];
        if (!e || e.type !== "CIRCLE") continue;
        add.push(...centerMarkEntities(e as any, currentLayer));
      }
      if (!add.length) { logCmd("CENTERMARK: select circle(s) first."); return; }
      addEntities(add); draw();
      logCmd(`CENTERMARK: ${add.length / 4} circle(s).`);
      return;
    }
    if (cmd === "CENTERLINE" || cmd === "CLINE") {
      if (!doc) { logCmd("CENTERLINE: no drawing."); return; }
      const idxs = [...sel].filter((i) => ents[i]?.type === "LINE");
      if (idxs.length < 2) { logCmd("CENTERLINE: select two parallel lines."); return; }
      const cl = centerLineBetween(ents[idxs[0]] as any, ents[idxs[1]] as any, currentLayer);
      if (!cl) { logCmd("CENTERLINE: could not build centerline."); return; }
      addEntities([cl]); draw();
      logCmd("CENTERLINE: 1 line created.");
      return;
    }
    if (cmd === "PURGELAYERS" || cmd === "PURLAY") {
      if (!doc) return;
      const removed = purgeEmptyLayers(doc);
      logCmd(removed.length ? `PURGELAYERS: removed ${removed.length} — ${removed.join(", ")}` : "PURGELAYERS: no empty layers.");
      draw();
      return;
    }
    if (cmd === "LAYSEL" || cmd === "SELLAYER") {
      if (!doc) return;
      const layer = (arg || currentLayer || "0").trim();
      const ids = selectIdsByLayer(ents, layer);
      sel.clear();
      for (const i of ids) if (selAccept(i)) sel.add(i);
      logCmd(`LAYSEL: ${sel.size} on layer "${layer}".`);
      refreshSelCount(); // 2D-32
      draw();
      return;
    }
    if (cmd === "TYPESEL" || cmd === "SELTYPE") {
      if (!doc) return;
      const typ = (arg || "").trim();
      if (!typ) { logCmd("TYPESEL: specify a type, e.g. TYPESEL CIRCLE"); return; }
      const ids = selectIdsByType(ents, typ);
      sel.clear();
      for (const i of ids) if (selAccept(i)) sel.add(i);
      logCmd(`TYPESEL: ${sel.size} × ${typ.toUpperCase()}.`);
      refreshSelCount(); // 2D-32
      draw();
      return;
    }
    if (cmd === "EXPORTSEL" || cmd === "WBLOCKSEL") {
      if (!doc) return;
      const idxs = [...sel];
      if (!idxs.length) { logCmd("EXPORTSEL: nothing selected."); return; }
      const b = selectionBounds(ents, idxs);
      const payload = {
        count: idxs.length,
        bounds: b,
        types: countByType(idxs.map((i) => ents[i]).filter(Boolean) as any),
      };
      try {
        void navigator.clipboard?.writeText?.(JSON.stringify(payload, null, 2));
        logCmd(`EXPORTSEL: ${idxs.length} object(s) summary copied to clipboard.`);
      } catch {
        logCmd(`EXPORTSEL: ${JSON.stringify(payload)}`);
      }
      return;
    }
    if (cmd === "DWGPROPS" || cmd === "DRAWINGPROPS") {
      if (!doc) { logCmd("DWGPROPS: no drawing."); return; }
      logCmd(drawingPropsSummary(doc, (doc as any).name || undefined));
      return;
    }
    if (cmd === "CENSUS" || cmd === "ENTCOUNT") {
      if (!doc) return;
      const by = countByType(ents);
      logCmd("CENSUS: " + (Object.entries(by).map(([k, v]) => `${k}=${v}`).join(", ") || "(empty)"));
      return;
    }
    if (cmd === "REGENALL" || cmd === "REA") {
      // Full redraw IS the regen: draw() rebuilds every cached layer from the
      // document (the old window-global "force regen" hook never existed).
      draw();
      logCmd("REGENALL: redraw complete.");
      return;
    }
    if (cmd === "CLRSEL" || cmd === "SELCLR") {
      sel.clear();
      refreshSelCount(); // 2D-32
      draw();
      logCmd("CLRSEL: selection cleared.");
      return;
    }
    if (cmd === "SELECTALL" || cmd === "SELALL") {
      if (!doc) return;
      sel.clear();
      for (let i = 0; i < ents.length; i++) {
        const e = ents[i];
        if (!e) continue;
        if (hidden.has(e.layer)) continue;
        if (isLayerLocked(e.layer)) continue;
        sel.add(i);
      }
      logCmd(`SELECTALL: ${sel.size} object(s).`);
      refreshSelCount(); // 2D-32
      draw();
      return;
    }
    if (cmd === "LAYCUR" || cmd === "SETCURLAYER") {
      if (!sel.size) { logCmd("LAYCUR: select an object first."); return; }
      const i = [...sel][0];
      const ly = ents[i]?.layer || "0";
      currentLayer = ly;
      logCmd(`LAYCUR: current layer = "${ly}".`);
      return;
    }
    if (cmd === "CHPROP" || cmd === "CHANGEPROP") {
      if (!sel.size) { logCmd("CHPROP: select objects first."); return; }
      const parts = (arg || "").trim().split(/\s+/).filter(Boolean);
      if (!parts.length) {
        logCmd("CHPROP: CHPROP LA <layer> · CHPROP C <aci> · CHPROP LT <linetype>");
        return;
      }
      const patch: { layer?: string; color?: number; lineType?: string } = {};
      for (let k = 0; k < parts.length; k++) {
        const t0 = parts[k].toUpperCase();
        const v = parts[k + 1];
        if ((t0 === "LA" || t0 === "LAYER") && v) { patch.layer = v; k++; }
        else if ((t0 === "C" || t0 === "COLOR") && v) { patch.color = Number(v); k++; }
        else if ((t0 === "LT" || t0 === "LTYPE") && v) { patch.lineType = v; k++; }
      }
      const n = chpropSelection(ents, [...sel], patch);
      markDirty();
      draw();
      logCmd(`CHPROP: ${n} object(s) updated.`);
      return;
    }
    if (cmd === "SOLID" || cmd === "SO") {
      if (!doc) return;
      const idxs = [...sel];
      const b = idxs.length ? selectionBounds(ents, idxs) : null;
      if (b) {
        const solid = solidFillEntity(
          [
            { x: b.minX, y: b.minY },
            { x: b.maxX, y: b.minY },
            { x: b.maxX, y: b.maxY },
            { x: b.minX, y: b.maxY },
          ],
          currentLayer,
        );
        if (solid) addEntities([solid]);
        draw();
        logCmd("SOLID: filled region from selection bounds.");
      } else {
        logCmd("SOLID: select objects first (uses selection bounding box).");
      }
      return;
    }
    if (cmd === "LENGTH" || cmd === "TOTALLEN") {
      if (!sel.size) { logCmd("LENGTH: select linear objects first."); return; }
      const len = totalLinearLength(ents, [...sel]);
      logCmd(`LENGTH: ${len.toFixed(4)} (drawing units) · ${sel.size} object(s)`);
      return;
    }
    if (cmd === "COUNT" || cmd === "SELCOUNT") {
      if (!sel.size) { logCmd("COUNT: nothing selected."); return; }
      const list = [...sel].map((i) => ents[i]).filter(Boolean) as any[];
      const by = countByType(list);
      logCmd(`COUNT: ${sel.size} total — ` + Object.entries(by).map(([k, v]) => `${k}=${v}`).join(", "));
      return;
    }
    if (cmd === "BBOX" || cmd === "BOUNDINGBOX") {
      if (!sel.size) { logCmd("BBOX: select objects first."); return; }
      const b = selectionBounds(ents, [...sel]);
      if (!b) { logCmd("BBOX: no measurable bounds."); return; }
      addEntities([bboxPolyline(b, currentLayer)]);
      draw();
      logCmd(`BBOX: ${b.minX.toFixed(3)},${b.minY.toFixed(3)} → ${b.maxX.toFixed(3)},${b.maxY.toFixed(3)}`);
      return;
    }
    if (cmd === "TORIENT" || cmd === "TEXTROT") {
      if (!sel.size) { logCmd("TORIENT: select TEXT/MTEXT first."); return; }
      const deg = Number(arg);
      if (!Number.isFinite(deg)) { logCmd("TORIENT: specify angle in degrees, e.g. TORIENT 45"); return; }
      const n = setTextRotation(ents, [...sel], deg);
      markDirty();
      draw();
      logCmd(n ? `TORIENT: ${n} text object(s) → ${deg}°` : "TORIENT: no TEXT/MTEXT in selection.");
      return;
    }
    if (cmd === "SETBYLAYER" || cmd === "BYLAYER") {
      if (!sel.size) { logCmd("SETBYLAYER: select objects first."); return; }
      const n = applyByLayer(ents, [...sel]);
      markDirty();
      draw();
      logCmd(`SETBYLAYER: ${n} object(s) set to ByLayer.`);
      return;
    }
    if (cmd === "MULTIPLE" || cmd === "MULTI") {
      multipleMode = true;
      logCmd("MULTIPLE: on — previous command will repeat until Esc. Run a command, or Esc to cancel.");
      if (lastCommandRaw && !/^MULTIPLE\b/i.test(lastCommandRaw)) {
        // immediately re-run last command once to start the loop feel
        executeDrawingCommand(lastCommandRaw);
      }
      return;
    }
    if (cmd === "SCALETEXT" || cmd === "STEXT") {
      if (!sel.size) { logCmd("SCALETEXT: select TEXT/MTEXT first."); return; }
      const f = Number(arg);
      if (!(f > 0)) { logCmd("SCALETEXT: specify factor, e.g. SCALETEXT 2"); return; }
      const n = scaleTextHeight(ents, [...sel], f);
      markDirty(); draw();
      logCmd(n ? `SCALETEXT: ${n} text × ${f}` : "SCALETEXT: no TEXT/MTEXT in selection.");
      return;
    }
    if (cmd === "JUSTIFYTEXT" || cmd === "JTEXT") {
      if (!sel.size) { logCmd("JUSTIFYTEXT: select TEXT first."); return; }
      const a = (arg || "").trim().toUpperCase();
      const map: Record<string, "left" | "center" | "right"> = {
        L: "left", LEFT: "left", C: "center", CENTER: "center", R: "right", RIGHT: "right",
      };
      const align = map[a];
      if (!align) { logCmd("JUSTIFYTEXT: use L, C or R"); return; }
      const n = justifyText(ents, [...sel], align);
      markDirty(); draw();
      logCmd(n ? `JUSTIFYTEXT: ${n} → ${align}` : "JUSTIFYTEXT: no TEXT in selection.");
      return;
    }
    if (cmd === "TCASE" || cmd === "TEXTCASE") {
      if (!sel.size) { logCmd("TCASE: select TEXT/MTEXT first."); return; }
      const m = ((arg || "").trim().toLowerCase()) as TextCase;
      if (!["upper", "lower", "title", "sentence"].includes(m)) { logCmd("TCASE: use UPPER, LOWER, TITLE or SENTENCE"); return; }
      const n = changeTextCase(ents, [...sel], m);
      if (n) { markDirty(); draw(); }
      logCmd(n ? `TCASE: ${n} text object(s) → ${m}` : "TCASE: no TEXT/MTEXT in selection.");
      return;
    }
    if (cmd === "TREPLACE" || cmd === "TEXTREPLACE") {
      if (!sel.size) { logCmd("TREPLACE: select TEXT/MTEXT first."); return; }
      const k = (arg || "").indexOf("|");
      if (k < 1) { logCmd("TREPLACE: use TREPLACE old|new"); return; }
      const n = replaceInText(ents, [...sel], arg.slice(0, k), arg.slice(k + 1));
      if (n) { markDirty(); draw(); }
      logCmd(n ? `TREPLACE: changed ${n} text object(s).` : "TREPLACE: no matches in the selected text.");
      return;
    }
    if (cmd === "TCOUNT" || cmd === "TEXTNUMBER") {
      if (!sel.size) { logCmd("TCOUNT: select TEXT/MTEXT first."); return; }
      const [a = "1", b = "1", pre = "", suf = ""] = (arg || "").trim().split(/\s+/);
      const start = Number(a), step = Number(b);
      if (!Number.isFinite(start) || !Number.isFinite(step)) { logCmd("TCOUNT: use TCOUNT [start] [step] [prefix] [suffix]"); return; }
      const n = numberTexts(ents, [...sel], start, step, pre, suf);
      if (n) { markDirty(); draw(); }
      logCmd(n ? `TCOUNT: numbered ${n} text object(s) from ${start} by ${step}.` : "TCOUNT: no TEXT/MTEXT in selection.");
      return;
    }
    if (cmd === "SNAPSEL" || cmd === "SNAPTOGRID") {
      if (!sel.size) { logCmd("SNAPSEL: select objects first."); return; }
      const step = (arg || "").trim() ? Number(arg) : 1;
      if (!(step > 0)) { logCmd("SNAPSEL: specify a positive grid step, e.g. SNAPSEL 0.5"); return; }
      const n = snapToGrid(ents, [...sel], step);
      markDirty(); draw();
      logCmd(`SNAPSEL: ${n} object(s) snapped to ${step}.`);
      return;
    }
    if (cmd === "ALIGNCX" || cmd === "ALIGNCY") {
      if (sel.size < 2) { logCmd(`${cmd}: ${domT("select two or more objects.")}`); return; }
      const n = alignCenters(ents, [...sel], cmd === "ALIGNCX" ? "x" : "y");
      if (n) { markDirty(); draw(); }
      logCmd(`${cmd}: ${domT("object(s) centred.")} ${n}`);
      return;
    }
    if (cmd === "CIRCLE2PL" || cmd === "CIRCLETOPL") {
      if (!sel.size) { logCmd("CIRCLE2PL: select circles first."); return; }
      const segs = (arg || "").trim() ? Number(arg) : 36;
      if (!(segs >= 3)) { logCmd("CIRCLE2PL: segments must be 3 or more."); return; }
      const out = circlesToPolylines(ents, [...sel], segs);
      if (!out.length) { logCmd("CIRCLE2PL: no circles in selection."); return; }
      addEntities(out); draw();
      logCmd(`CIRCLE2PL: ${out.length} polyline(s) created (${Math.floor(segs)} segments each).`);
      return;
    }
    if (cmd === "PL2POINTS" || cmd === "VERTEXPOINTS") {
      if (!sel.size) { logCmd("PL2POINTS: select polylines or lines first."); return; }
      const out = verticesToPoints(ents, [...sel], currentLayer);
      if (!out.length) { logCmd("PL2POINTS: no vertices found."); return; }
      addEntities(out); draw();
      logCmd(`PL2POINTS: ${out.length} point(s) placed.`);
      return;
    }
    if (cmd === "COPYTOLAYER" || cmd === "COPY2LAY") {
      if (!sel.size) { logCmd("COPYTOLAYER: select objects first."); return; }
      const layer = (arg || "").trim();
      if (!layer) { logCmd("COPYTOLAYER: specify target layer, e.g. COPYTOLAYER Annot"); return; }
      const clones = cloneEntitiesToLayer(ents, [...sel], layer);
      addEntities(clones); draw();
      logCmd(`COPYTOLAYER: ${clones.length} → "${layer}"`);
      return;
    }
    if (cmd === "LAYMOV" || cmd === "MOVETOLAYER") {
      if (!sel.size) { logCmd("LAYMOV: select objects first."); return; }
      const layer = (arg || "").trim();
      if (!layer) { logCmd("LAYMOV: specify layer, e.g. LAYMOV Walls"); return; }
      const n = setEntitiesLayer(ents, [...sel], layer);
      markDirty(); draw();
      logCmd(`LAYMOV: ${n} → "${layer}"`);
      return;
    }
    if (cmd === "AREASEL" || cmd === "AREASEL") {
      if (!sel.size) { logCmd("AREASEL: select closed polylines/circles."); return; }
      const a = selectionArea(ents, [...sel]);
      logCmd(`AREASEL: ${a.toFixed(4)} (drawing units²)`);
      return;
    }
    if (cmd === "REVERSEPL" || cmd === "REVPL") {
      if (!sel.size) { logCmd("REVERSEPL: select polylines first."); return; }
      const n = reversePolyline(ents, [...sel]);
      markDirty(); draw();
      logCmd(n ? `REVERSEPL: ${n} polyline(s)` : "REVERSEPL: no polylines in selection.");
      return;
    }
    if (cmd === "CLOSEPL" || cmd === "PLCLOSE") {
      if (!sel.size) { logCmd("CLOSEPL: select polylines first."); return; }
      const n = setPolylineClosed(ents, [...sel], true);
      markDirty(); draw();
      logCmd(n ? `CLOSEPL: ${n} closed` : "CLOSEPL: no polylines.");
      return;
    }
    if (cmd === "OPENPL" || cmd === "PLOPEN") {
      if (!sel.size) { logCmd("OPENPL: select polylines first."); return; }
      const n = setPolylineClosed(ents, [...sel], false);
      markDirty(); draw();
      logCmd(n ? `OPENPL: ${n} opened` : "OPENPL: no polylines.");
      return;
    }
    if (cmd === "MARKMID" || cmd === "MIDPTS") {
      if (!sel.size) { logCmd("MARKMID: select lines/polylines first."); return; }
      const pts = midpointMarkers(ents, [...sel], currentLayer);
      if (!pts.length) { logCmd("MARKMID: no segments found."); return; }
      addEntities(pts); draw();
      logCmd(`MARKMID: ${pts.length} point(s)`);
      return;
    }
    if (cmd === "MARKINT" || cmd === "INTPTS") {
      if (sel.size < 2) { logCmd("MARKINT: select at least two linear objects."); return; }
      const pts = intersectionMarkers(ents, [...sel], currentLayer);
      if (!pts.length) { logCmd("MARKINT: no intersections found."); return; }
      addEntities(pts); draw();
      logCmd(`MARKINT: ${pts.length} intersection(s)`);
      return;
    }
    if (cmd === "MOVEBY" || cmd === "MVD") {
      if (!sel.size) { logCmd("MOVEBY: select objects first."); return; }
      const parts = (arg || "").trim().split(/\s+/).map(Number);
      if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
        logCmd("MOVEBY: specify dx dy, e.g. MOVEBY 10 0");
        return;
      }
      const n = moveEntitiesBy(ents, [...sel], parts[0], parts[1]);
      markDirty(); draw();
      logCmd(`MOVEBY: ${n} object(s) by ${parts[0]}, ${parts[1]}`);
      return;
    }
    if (cmd === "SCALEBY" || cmd === "SCBY") {
      if (!sel.size) { logCmd("SCALEBY: select objects first."); return; }
      const f = Number(arg);
      if (!(f > 0)) { logCmd("SCALEBY: specify factor, e.g. SCALEBY 2"); return; }
      const c = selectionCentroid(ents, [...sel]);
      if (!c) { logCmd("SCALEBY: no bounds."); return; }
      const n = scaleEntitiesAbout(ents, [...sel], c.x, c.y, f);
      markDirty(); draw();
      logCmd(`SCALEBY: ${n} × ${f} about ${c.x.toFixed(3)},${c.y.toFixed(3)}`);
      return;
    }
    if (cmd === "ROTATEBY" || cmd === "ROBY") {
      if (!sel.size) { logCmd("ROTATEBY: select objects first."); return; }
      const deg = Number(arg);
      if (!Number.isFinite(deg)) { logCmd("ROTATEBY: specify degrees, e.g. ROTATEBY 90"); return; }
      const c = selectionCentroid(ents, [...sel]);
      if (!c) { logCmd("ROTATEBY: no bounds."); return; }
      const n = rotateEntitiesAbout(ents, [...sel], c.x, c.y, deg);
      markDirty(); draw();
      logCmd(`ROTATEBY: ${n} by ${deg}°`);
      return;
    }
    if (cmd === "MIRRORX" || cmd === "MX") {
      if (!sel.size) { logCmd("MIRRORX: select objects first."); return; }
      const c = selectionCentroid(ents, [...sel]);
      if (!c) return;
      const n = mirrorEntities(ents, [...sel], "x", c.y);
      markDirty(); draw();
      logCmd(`MIRRORX: ${n} object(s)`);
      return;
    }
    if (cmd === "MIRRORY" || cmd === "MY") {
      if (!sel.size) { logCmd("MIRRORY: select objects first."); return; }
      const c = selectionCentroid(ents, [...sel]);
      if (!c) return;
      const n = mirrorEntities(ents, [...sel], "y", c.x);
      markDirty(); draw();
      logCmd(`MIRRORY: ${n} object(s)`);
      return;
    }
    if (cmd === "ALIGNL" || cmd === "ALLEFT") {
      if (sel.size < 2) { logCmd("ALIGNL: select 2+ objects."); return; }
      const n = alignSelection(ents, [...sel], "left");
      markDirty(); draw();
      logCmd(`ALIGNL: ${n} adjusted`);
      return;
    }
    if (cmd === "ALIGNR" || cmd === "ALRIGHT") {
      if (sel.size < 2) { logCmd("ALIGNR: select 2+ objects."); return; }
      const n = alignSelection(ents, [...sel], "right");
      markDirty(); draw();
      logCmd(`ALIGNR: ${n} adjusted`);
      return;
    }
    if (cmd === "ALIGNT" || cmd === "ALTOP") {
      if (sel.size < 2) { logCmd("ALIGNT: select 2+ objects."); return; }
      const n = alignSelection(ents, [...sel], "top");
      markDirty(); draw();
      logCmd(`ALIGNT: ${n} adjusted`);
      return;
    }
    if (cmd === "ALIGNB" || cmd === "ALBOTTOM") {
      if (sel.size < 2) { logCmd("ALIGNB: select 2+ objects."); return; }
      const n = alignSelection(ents, [...sel], "bottom");
      markDirty(); draw();
      logCmd(`ALIGNB: ${n} adjusted`);
      return;
    }
    if (cmd === "DISTRIBUTE" || cmd === "DISTR") {
      if (sel.size < 3) { logCmd("DISTRIBUTE: select 3+ objects."); return; }
      const axis = (arg || "X").trim().toUpperCase() === "Y" ? "y" : "x";
      const n = distributeSelection(ents, [...sel], axis as "x" | "y");
      markDirty(); draw();
      logCmd(`DISTRIBUTE ${axis.toUpperCase()}: ${n} adjusted`);
      return;
    }
    if (cmd === "LAYHIDEM" || cmd === "LAYHIDEMULTI" || cmd === "HM") {
      if (!sel.size) { logCmd("LAYHIDEM: select objects first (hides every layer in the selection)."); return; }
      const names = hideLayersOfSelection(ents, [...sel], hidden);
      // also mark layer table off when present
      for (const n of names) {
        const ly = doc?.layers?.find((l) => l.name === n);
        if (ly) ly.off = true;
      }
      logCmd(`LAYHIDEM: hid ${names.length} layer(s): ${names.join(", ")}`);
      try { buildLayers(); } catch { /* */ }
      draw();
      return;
    }
    if (cmd === "LAYSHOWM" || cmd === "LAYSHOWMULTI" || cmd === "SM") {
      if (!sel.size) { logCmd("LAYSHOWM: select objects first."); return; }
      const names = showLayersOfSelection(ents, [...sel], hidden);
      for (const n of names) {
        const ly = doc?.layers?.find((l) => l.name === n);
        if (ly) { ly.off = false; ly.frozen = false; }
      }
      logCmd(`LAYSHOWM: showed ${names.length} layer(s): ${names.join(", ")}`);
      try { buildLayers(); } catch { /* */ }
      draw();
      return;
    }
    if (cmd === "LAYINV" || cmd === "LAYINVERT") {
      const all = (doc?.layers ?? []).map((l) => l.name).filter(Boolean);
      invertLayerVisibility(all, hidden);
      for (const l of doc?.layers ?? []) l.off = hidden.has(l.name);
      logCmd(`LAYINV: inverted ${all.length} layer(s).`);
      try { buildLayers(); } catch { /* */ }
      draw();
      return;
    }
    if (cmd === "LAYFILTER" || cmd === "LAYHIDEPAT") {
      const pat = (arg || "").trim();
      if (!pat) { logCmd("LAYFILTER: specify pattern, e.g. LAYFILTER A-* or LAYFILTER *WALL*"); return; }
      const all = (doc?.layers ?? []).map((l) => l.name);
      const hit = hideLayersByPattern(all, pat, hidden);
      for (const n of hit) {
        const ly = doc?.layers?.find((l) => l.name === n);
        if (ly) ly.off = true;
      }
      logCmd(hit.length ? `LAYFILTER: hid ${hit.length} — ${hit.join(", ")}` : `LAYFILTER: no layers match "${pat}"`);
      try { buildLayers(); } catch { /* */ }
      draw();
      return;
    }
    if (cmd === "LAYLIST" || cmd === "LAYLS") {
      const rows = (doc?.layers ?? []).map((l) => {
        const state = hidden.has(l.name) || l.off ? "OFF" : l.frozen ? "FROZEN" : "ON";
        return `${l.name}=${state}`;
      });
      logCmd(rows.length ? `LAYLIST: ${rows.join(" · ")}` : "LAYLIST: no layers");
      return;
    }
    if (cmd === "COLOR" || cmd === "COL") {
      if (!arg) {
        const cur = getCurrentDrawingProps().color;
        logCmd(`COLOR = ${cur ?? "ByLayer"}. Set with COLOR <aci 1-255> or COLOR BYLAYER`);
        return;
      }
      if (/^bylayer$/i.test(arg.trim())) {
        setCurrentColor(undefined);
        logCmd("COLOR = ByLayer");
        return;
      }
      const aci = Number(arg);
      if (!Number.isFinite(aci) || aci < 1 || aci > 255) {
        logCmd("COLOR: use ACI 1–255 or BYLAYER");
        return;
      }
      setCurrentColor(aci);
      logCmd(`COLOR = ${aci}`);
      return;
    }
    if (cmd === "LWEIGHT" || cmd === "LW") {
      if (!arg) {
        // AutoCAD's LWEIGHT opens the settings dialog; a bare number still sets
        // the weight for new objects without a trip through it.
        openLineweightDialog(styleApi);
        return;
      }
      if (/^bylayer$/i.test(arg.trim())) {
        setCurrentLineweight(undefined);
        logCmd("LWEIGHT = ByLayer");
        return;
      }
      const mm = Number(arg);
      if (!(mm >= 0)) { logCmd("LWEIGHT: specify mm, e.g. LWEIGHT 0.25"); return; }
      setCurrentLineweight(mm);
      logCmd(`LWEIGHT = ${mm} mm`);
      return;
    }
    if (cmd === "CELWEIGHT" || cmd === "CELW") {
      // The variable behind the LWEIGHT dialog's weight: no argument reads it
      // back, a weight or BYLAYER sets what new objects get.
      if (!arg) {
        const cur = getCurrentDrawingProps().lineweight;
        logCmd(`CELWEIGHT = ${cur == null ? "ByLayer" : formatLineweight(cur, getLineweightSettings().units)}`);
        return;
      }
      if (/^(bylayer|byblock)$/i.test(arg.trim())) {
        setCurrentLineweight(undefined);
        logCmd("CELWEIGHT = ByLayer");
        return;
      }
      const mm = Number(arg);
      if (!(mm >= 0)) { logCmd("CELWEIGHT: specify a weight in mm or BYLAYER, e.g. CELWEIGHT 0.35"); return; }
      const weight = nearestLineweight(mm);
      setCurrentLineweight(weight);
      logCmd(`CELWEIGHT = ${formatLineweight(weight, getLineweightSettings().units)}`);
      return;
    }
    if (cmd === "LWDISPLAY" || cmd === "LWDISP") {
      // Same flag the status bar's LWT button and the dialog's Display box drive.
      if (!arg) { logCmd(`LWDISPLAY = ${lwtOn ? "On" : "Off"}`); return; }
      const v = arg.trim().toLowerCase();
      const on = /^(on|1|yes|true)$/.test(v) ? true : /^(off|0|no|false)$/.test(v) ? false : null;
      if (on == null) { logCmd("LWDISPLAY: use ON or OFF"); return; }
      styleApi.setLineweightDisplay(on);
      logCmd(`LWDISPLAY = ${on ? "On" : "Off"} — lineweights are ${on ? "drawn at their weight" : "drawn as hairlines"}`);
      return;
    }
    if (cmd === "LWDEFAULT") {
      const s = getLineweightSettings();
      if (!arg) { logCmd(`LWDEFAULT = ${formatLineweight(s.defaultMm, s.units)}`); return; }
      const mm = Number(arg);
      if (!(mm >= 0)) { logCmd("LWDEFAULT: specify a weight in mm, e.g. LWDEFAULT 0.25"); return; }
      const next = setLineweightSettings({ defaultMm: nearestLineweight(mm) });
      logCmd(`LWDEFAULT = ${formatLineweight(next.defaultMm, next.units)} — the Default entry in the weight list`);
      return;
    }
    if (cmd === "LWUNITS") {
      const s = getLineweightSettings();
      if (!arg) { logCmd(`LWUNITS = ${s.units === "in" ? "1 (inches)" : "0 (millimetres)"}`); return; }
      const v = arg.trim().toLowerCase();
      const units = /^(0|mm|millimetres|millimeters)$/.test(v) ? "mm" : /^(1|in|inch|inches)$/.test(v) ? "in" : null;
      if (!units) { logCmd("LWUNITS: use 0 (millimetres) or 1 (inches)"); return; }
      const next = setLineweightSettings({ units });
      logCmd(`LWUNITS = ${next.units === "in" ? "1 (inches)" : "0 (millimetres)"} — the weight list now reads in ${next.units === "in" ? "inches" : "millimetres"}`);
      return;
    }
    if (cmd === "CELTYPE" || cmd === "CELLT") {
      const name = (arg || "").trim();
      if (!name) {
        logCmd(`CELTYPE = ${getCurrentDrawingProps().lineType ?? "ByLayer"}`);
        return;
      }
      if (/^bylayer$/i.test(name)) {
        setCurrentLineType(undefined);
        logCmd("CELTYPE = ByLayer");
        return;
      }
      setCurrentLineType(name);
      logCmd(`CELTYPE = ${name}`);
      return;
    }
    if (cmd === "SELBYLAYER" || cmd === "SBL") {
      if (!sel.size) { logCmd("SELBYLAYER: select a seed object first."); return; }
      const layers = new Set(layersOfSelection(ents, [...sel]));
      sel.clear();
      for (let i = 0; i < ents.length; i++) {
        if (ents[i]?.layer && layers.has(ents[i].layer) && !isLayerLocked(ents[i].layer)) sel.add(i);
      }
      logCmd(`SELBYLAYER: ${sel.size} on ${[...layers].join(", ")}`);
      refreshSelCount(); // 2D-32
      draw();
      return;
    }
    if (cmd === "COPYBY" || cmd === "COBY") {
      if (!sel.size) { logCmd("COPYBY: select objects first."); return; }
      const parts = (arg || "").trim().split(/\s+/).map(Number);
      if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
        logCmd("COPYBY: specify dx dy, e.g. COPYBY 10 0");
        return;
      }
      const clones = duplicateSelection(ents, [...sel], parts[0], parts[1]);
      addEntities(clones); draw();
      logCmd(`COPYBY: ${clones.length} copy(ies) offset ${parts[0]},${parts[1]}`);
      return;
    }
    if (cmd === "ERASEOUT" || cmd === "CROPDEL") {
      if (!sel.size) { logCmd("ERASEOUT: select the keep region objects first."); return; }
      const b = selectionBounds(ents, [...sel]);
      if (!b) { logCmd("ERASEOUT: no bounds."); return; }
      const outside = eraseOutsideBounds(ents, b);
      // Bulk delete must not touch locked layers.
      const rm = new Set(outside.filter((i) => !isLayerLocked(ents[i]?.layer ?? "")));
      if (!rm.size) { logCmd(outside.length ? "ERASEOUT: everything outside the bounds is on a locked layer." : "ERASEOUT: nothing outside selection bounds."); return; }
      const removed: DxfEntity[] = [];
      const keep: DxfEntity[] = [];
      ents.forEach((e, i) => { if (rm.has(i)) removed.push(e); else keep.push(e); });
      pushUndoAct({ type: "delete", entities: removed });
      ents = keep;
      // 2D-21: see eraseSelected — never rebind the stashed model in-session.
      if (layoutI < 0 && !blockEdit) modelEnts = keep;
      sel.clear();
      refreshSelCount(); // 2D-32
      markDirty();
      idx = M.buildIndex(ents, bounds ?? { minX: 0, minY: 0, maxX: 1, maxY: 1 });
      syncSpaceIndex();
      draw();
      logCmd(`ERASEOUT: deleted ${removed.length} outside bounds${outside.length > removed.length ? ` (${outside.length - removed.length} locked-layer object(s) kept)` : ""}`);
      return;
    }
    if (cmd === "FILLETRAD" || cmd === "FILLETR") {
      if (!arg) { logCmd(`FILLETRAD = ${filletR}`); return; }
      const r = Number(arg);
      if (!(r >= 0)) { logCmd("FILLETRAD: specify radius ≥ 0"); return; }
      applyFilletRadius(r);
      logCmd(`FILLETRAD = ${r}`);
      return;
    }
    // A7: PLINEWID — the default width for newly drawn polylines
    // (persisted like FILLETRAD). The W option inside PLINE overrides
    // it for the next segment of the polyline being drawn.
    if (cmd === "PLINEWID") {
      if (!arg) { logCmd(`PLINEWID = ${getPlineWidthStore(0)}`); return; }
      const w = Number(arg);
      if (!(w >= 0)) { logCmd("PLINEWID: specify width ≥ 0"); return; }
      setPlineWidthStore(w);
      if (tool === "poly" && pts.length === 0) polyNextW = { start: w, end: w };
      logCmd(`PLINEWID = ${w}`);
      return;
    }
    if (cmd === "CHAMFERD" || cmd === "CHAMFERDIST") {
      if (!arg) {
        logCmd(`CHAMFERD = ${chamferD[0]}, ${chamferD[1]}`);
        return;
      }
      const parts = arg.trim().split(/\s+/).map(Number);
      if (!Number.isFinite(parts[0])) { logCmd("CHAMFERD: CHAMFERD <d1> [d2]"); return; }
      applyChamferDistances(parts[0], parts[1] ?? parts[0]);
      logCmd(`CHAMFERD = ${parts[0]}, ${parts[1] ?? parts[0]}`);
      return;
    }
    if (cmd === "TRIMMODE") {
      if (!arg) { logCmd(`TRIMMODE = ${trimMode ? 1 : 0} (${trimModeLabel()})`); return; }
      const t = arg.trim().toUpperCase();
      if (t === "1" || t === "ON") { trimMode = true; logCmd("TRIMMODE = 1 (Trim)"); }
      else if (t === "0" || t === "OFF") { trimMode = false; logCmd("TRIMMODE = 0 (No trim)"); }
      else logCmd("TRIMMODE: specify 0 (No trim) or 1 (Trim)");
      return;
    }
    if (cmd === "XPLODEPL" || cmd === "XPL") {
      if (!sel.size) { logCmd("XPLODEPL: select polylines first."); return; }
      const lines = explodePolylines(ents, [...sel]);
      if (!lines.length) { logCmd("XPLODEPL: no polylines in selection."); return; }
      // erase selected polylines then add lines
      const plIdx = new Set([...sel].filter((i) => ents[i]?.type === "LWPOLYLINE"));
      const removed: DxfEntity[] = [];
      const keep: DxfEntity[] = [];
      ents.forEach((e, i) => { if (plIdx.has(i)) removed.push(e); else keep.push(e); });
      pushUndoAct({ type: "delete", entities: removed });
      ents = keep;
      // 2D-21: see eraseSelected — never rebind the stashed model in-session.
      if (layoutI < 0 && !blockEdit) modelEnts = keep;
      sel.clear();
      refreshSelCount(); // 2D-32
      addEntities(lines);
      draw();
      logCmd(`XPLODEPL: ${removed.length} polyline(s) → ${lines.length} line(s)`);
      return;
    }
    if (cmd === "AUDITZL" || cmd === "PURGEZL") {
      const zeroLen = removeZeroLength(ents);
      // Bulk delete must not touch locked layers.
      const rm = new Set(zeroLen.filter((i) => !isLayerLocked(ents[i]?.layer ?? "")));
      if (!rm.size) { logCmd(zeroLen.length ? `AUDITZL: ${zeroLen.length} zero-length line(s) on locked layer(s) — left in place.` : `AUDITZL: no zero-length lines (${countZeroLength(ents)} found).`); return; }
      const removed: DxfEntity[] = [];
      const keep: DxfEntity[] = [];
      ents.forEach((e, i) => { if (rm.has(i)) removed.push(e); else keep.push(e); });
      pushUndoAct({ type: "delete", entities: removed });
      ents = keep;
      // 2D-21: see eraseSelected — never rebind the stashed model in-session.
      if (layoutI < 0 && !blockEdit) modelEnts = keep;
      sel.clear();
      refreshSelCount(); // 2D-32
      markDirty();
      draw();
      logCmd(`AUDITZL: removed ${removed.length} zero-length line(s)${zeroLen.length > removed.length ? ` (${zeroLen.length - removed.length} locked-layer line(s) kept)` : ""}`);
      return;
    }
    if (cmd === "SNAPUNIT" || cmd === "SNAPU") {
      if (!arg) { logCmd(`SNAPUNIT = ${userSnapStep ?? "(auto)"}`); return; }
      if (/^auto$/i.test(arg.trim())) { userSnapStep = null; logCmd("SNAPUNIT = auto"); return; }
      const v = Number(arg);
      if (!(v > 0)) { logCmd("SNAPUNIT: specify spacing > 0"); return; }
      userSnapStep = v;
      try { localStorage.setItem("obs.cad.snapUnit", String(v)); } catch { /* */ }
      logCmd(`SNAPUNIT = ${v}`);
      return;
    }
    if (cmd === "GRIDUNIT" || cmd === "GRIDU") {
      if (!arg) { logCmd(`GRIDUNIT = ${userGridStep ?? "(auto)"}`); return; }
      if (/^auto$/i.test(arg.trim())) { userGridStep = null; draw(); logCmd("GRIDUNIT = auto"); return; }
      const v = Number(arg);
      if (!(v > 0)) { logCmd("GRIDUNIT: specify spacing > 0"); return; }
      userGridStep = v;
      try { localStorage.setItem("obs.cad.gridUnit", String(v)); } catch { /* */ }
      draw();
      logCmd(`GRIDUNIT = ${v}`);
      return;
    }
    if (cmd === "DWGHELP" || cmd === "DWGTIP") {
      logCmd(
        "DWGHELP: If DWG fails — (1) redeploy so prebuild copies LibreDWG to /plugins/libredwg " +
        "(2) or SAVEAS DXF ASCII R2013/R2018 and open the DXF " +
        "(3) large AC1032 files may overflow the built-in reader; DXF is the reliable path.",
      );
      return;
    }
    if (cmd === "LAYERSTATS" || cmd === "LAYSTAT") {
      const counts: Record<string, number> = {};
      for (const e of ents) {
        const ly = e.layer || "0";
        counts[ly] = (counts[ly] || 0) + 1;
      }
      const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`);
      logCmd(rows.length ? `LAYERSTATS: ${rows.join(" · ")}` : "LAYERSTATS: empty");
      return;
    }

    if (cmd === "BREAKLINE" || cmd === "BRKLN") { setTool("breakline"); return; }
    if (cmd === "LAYMRG" || cmd === "LAYMERGE") { setTool("laymrg"); return; }
    if (cmd === "LAYDEL" || cmd === "LAYDELETE") { setTool("laydel"); return; }
    if (cmd === "LAYREN" || cmd === "LAYRENAME") {
      const args = parts.slice(1);
      const done = (ok: boolean) => { if (ok) { buildLayers(); draw(); } };
      if (args.length >= 2) void renameLayerByName(args[0], args.slice(1).join(" ")).then(done);
      else if (args.length === 1) void renameLayerByName(args[0]).then(done);
      else {
        void promptLine("Rename layer", "Layer to rename", currentLayer).then((old) => {
          if (old == null) return;
          void renameLayerByName(old).then(done);
        });
      }
      return;
    }
    if (cmd === "LAYWALK" || cmd === "LWALK") { openLayWalk(); return; }
    if (cmd === "LAYFRZ" || cmd === "LFRZ") { runLayFrz(); return; }
    if (cmd === "LAYTHW" || cmd === "LTHW") { runLayThw(); return; }
    /* ── Collaborate tab ── */
    if (cmd === "PUBLISH" || cmd === "PUB") { publishAll(); return; }
    if (cmd === "SHAREVIEW" || cmd === "SHARE") { shareView(); return; }
    if (cmd === "DWGHISTORY" || cmd === "HISTORY") { openDwgHistory(); return; }
    if (cmd === "CHECKSTANDARDS" || cmd === "CHKSTD") { openCheckStandards(); return; }
    if (cmd === "CAL" || cmd === "QUICKCALC" || cmd === "QC") {
      const expr = trimmed.slice(parts[0].length).trim();
      if (!expr) logCmd("CAL: enter an expression — e.g. CAL 2*PI*25 · sin/cos/tan (degrees) · sqrt/abs/round/min/max.");
      else {
        const v = evalExpr(expr);
        logCmd(v == null ? `CAL: cannot evaluate "${expr}".` : `CAL = ${v}`);
      }
      return;
    }
    // Bare arithmetic expression while a tool waits for a number (drawing workspace CAL on the fly)
    if (isCalcExpr(trimmed)) {
      const v = evalExpr(trimmed);
      if (v != null && Number.isFinite(v)) {
        if (applyDirectDistance(v)) {
          draw();
          return;
        }
        if (pendingNumeric) {
          const f = pendingNumeric;
          pendingNumeric = null;
          f(v);
          draw();
          return;
        }
        logCmd(`CAL = ${v}`);
        return;
      }
    }

    if (cmd === "?" || cmd === "HELP") {
      openCadCommandList(
        CAD_COMMANDS.map((c) => ({
          name: c.name,
          aliases: effectiveAliases(c.name, c.aliases),
          description: c.description,
        })),
      );
      return;
    }

    logCmd(`${domT("Unknown command")} "${trimmed}". ${domT("Press ? for drawing workspace command list.")}`);
  }

  // The palette rows reach the drawing command line through this.
  cadRunCommand = executeDrawingCommand;
  cadDxfTextProvider = () => {
    const built = dxfTextForOpenDrawing();
    return built ? { text: built.text, name: `${base()}.dxf`, entities: built.entities } : null;
  };
  cmdInput.addEventListener("input", () => {
    const q = cmdInput.value.trim().toUpperCase();
    if (!q) {
      cmdAutoEl.style.display = "none";
      return;
    }
    const matches = CAD_COMMANDS.filter(
      (c) => cadCommandMatches(c, q),
    ).slice(0, 7);

    if (matches.length === 0) {
      cmdAutoEl.style.display = "none";
      return;
    }

    cmdAutoEl.innerHTML = matches
      .map(
        (m, idx) => `
        <div class="obs-cmd-auto-item ${idx === 0 ? "active" : ""}" data-cmd="${m.name}">
          <div><strong>${m.name}</strong> <span style="color:#94a3b8">(${cadAliasesOf(m).join(", ")})</span></div>
          <div style="font-size:10px;color:#94a3b8">${m.description}</div>
        </div>
      `,
      )
      .join("");

    cmdAutoEl.style.display = "flex";

    cmdAutoEl.querySelectorAll(".obs-cmd-auto-item").forEach((item) => {
      item.addEventListener("click", () => {
        executeDrawingCommand(item.getAttribute("data-cmd") || "");
      });
    });
  });

  cmdInput.addEventListener("keydown", (e) => {
    if (e.key === " " || e.code === "Space") {
      if (isExactCadCommandToken(cmdInput.value)) {
        e.preventDefault();
        executeDrawingCommand(cmdInput.value);
      }
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const v = cmdInput.value.trim();
      if (!v) {
        // DDEDIT / MLEADER: empty Enter = keep existing text / cancel, not repeat.
        if (pendingText) {
          const f = pendingText;
          pendingText = null;
          f("");
        } else repeatLastCommand();
        return;
      }
      executeDrawingCommand(cmdInput.value);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (cmdHistoryIdx > 0) {
        cmdHistoryIdx--;
        cmdInput.value = cmdHistory[cmdHistoryIdx];
      }
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (cmdHistoryIdx < cmdHistory.length - 1) {
        cmdHistoryIdx++;
        cmdInput.value = cmdHistory[cmdHistoryIdx];
      } else {
        cmdHistoryIdx = cmdHistory.length;
        cmdInput.value = "";
      }
    } else if (e.key === "Tab") {
      e.preventDefault();
      const first = cmdAutoEl.querySelector<HTMLElement>(".obs-cmd-auto-item");
      if (first) {
        executeDrawingCommand(first.getAttribute("data-cmd") || "");
      }
    }
  });

  root.querySelector("[data-r=cmdrun]")?.addEventListener("click", () => {
    executeDrawingCommand(cmdInput.value);
  });

  /* ── Overlays: Help, Units, Plot ── */
  let helpEl: HTMLDivElement | null = null;
  function closeOverlay(): void {
    helpEl?.remove();
    helpEl = null;
    cv.focus({ preventScroll: true });
  }

  /* ── Express Tools / Collaborate dialogs ── */

  /** LAYWALK — walk the drawing layer by layer; close restores the previous visibility. */
  function openLayWalk(): void {
    if (!doc) return;
    const prev = new Set(hidden);
    const panel = openOverlay(
      `<b style="font-size:15px;color:#38bdf8">LAYWALK — walk the drawing layer by layer</b>` +
      `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:12px;max-height:280px;overflow:auto">` +
      doc.layers.map((l) => `<button data-lw="${escapeHtml(l.name)}" style="padding:5px 10px">${escapeHtml(l.name)}</button>`).join("") +
      `</div>` +
      `<div style="margin-top:12px;font-size:11px;color:#9aa4b2">Click layers to show only that layer (toggle = add / remove). Close restores what was visible before.</div>` +
      `<div style="margin-top:12px;text-align:end"><button data-r="lw-close" style="padding:6px 14px">Close — restore all</button></div>`,
    );
    const walking = new Set<string>();
    panel.querySelectorAll<HTMLButtonElement>("[data-lw]").forEach((b) => {
      b.onclick = () => {
        const n = b.dataset.lw!;
        if (walking.has(n)) walking.delete(n);
        else walking.add(n);
        hidden.clear();
        if (walking.size) {
          for (const l of doc!.layers) if (!walking.has(l.name)) hidden.add(l.name);
        } else {
          for (const h of prev) hidden.add(h);
        }
        b.classList.toggle("on", walking.has(n));
        draw();
      };
    });
    panel.querySelector("[data-r=lw-close]")?.addEventListener("click", () => {
      hidden.clear();
      for (const h of prev) hidden.add(h);
      closeOverlay();
      draw();
    });
  }

  /** DWGHISTORY — the session command history of this drawing (audit trail). */
  function openDwgHistory(): void {
    const lines = cmdHistEl ? Array.from(cmdHistEl.children).map((d) => d.textContent ?? "") : [];
    const tail = lines.slice(-300).join("\n") || "(no commands run yet in this session)";
    const panel = openOverlay(
      `<b style="font-size:15px;color:#38bdf8">DWGHISTORY — session command history</b>` +
      `<div style="font-size:11px;color:#9aa4b2;margin-top:4px">${escapeHtml(name || "Drawing")} · last ${Math.min(300, lines.length)} entries · ${undoDepth()} undo step(s) deep</div>` +
      `<pre style="white-space:pre-wrap;font:11px/1.5 ui-monospace,monospace;background:#0b0d12;border:1px solid #2a3140;border-radius:8px;padding:12px;margin-top:12px;max-height:320px;overflow:auto">${escapeHtml(tail)}</pre>` +
      `<div style="margin-top:12px;text-align:end"><button data-r="h-close" style="padding:6px 14px">Close</button></div>`,
    );
    panel.querySelector("[data-r=h-close]")?.addEventListener("click", closeOverlay);
  }

  /** CHECKSTANDARDS — audit layers / linetypes / text styles against the standard rules. */
  function openCheckStandards(): void {
    if (!doc) return;
    const issues = P.checkStandards(doc);
    const body = issues.length
      ? issues
          .map(
            (i) =>
              `<div style="display:flex;gap:10px;align-items:baseline;padding:4px 0;border-bottom:1px solid #222a37">` +
              `<span style="flex:none;font-weight:600;color:${i.severity === "error" ? "#f87171" : "#fbbf24"}">${i.severity === "error" ? "ERROR" : "WARN"}</span>` +
              `<span>${escapeHtml(i.message)}</span></div>`,
          )
          .join("")
      : `<div style="color:#4ade80;padding:8px 0">No standards problems found — layers, linetypes and text styles all resolve.</div>`;
    const panel = openOverlay(
      `<b style="font-size:15px;color:#38bdf8">CHECKSTANDARDS — drawing standards audit</b>` +
      `<div style="font-size:11px;color:#9aa4b2;margin-top:4px">${escapeHtml(name || "Drawing")} · ${doc.layers.length} layers · ${ents.length} objects · ${issues.length} issue(s)</div>` +
      `<div style="margin-top:12px;font-size:12px">${body}</div>` +
      `<div style="margin-top:14px;text-align:end"><button data-r="s-close" style="padding:6px 14px">Close</button></div>`,
    );
    panel.querySelector("[data-r=s-close]")?.addEventListener("click", closeOverlay);
    logCmd(`CHECKSTANDARDS: ${issues.length} issue(s) found — ${issues.filter((i) => i.severity === "error").length} error(s), ${issues.filter((i) => i.severity === "warning").length} warning(s).`);
  }

  function openOverlay(html: string): HTMLDivElement {
    helpEl?.remove();
    const el = document.createElement("div");
    helpEl = el;
    el.style.cssText =
      "position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.65);z-index:20;backdrop-filter:blur(4px)";
    el.innerHTML = `<div data-r="panel" style="background:#151a23;border:1px solid #334155;border-radius:10px;padding:20px 24px;max-width:680px;max-height:88%;overflow:auto;line-height:1.6;box-shadow:0 8px 32px rgba(0,0,0,0.6)">${html}</div>`;
    el.onclick = (ev) => {
      if (ev.target === el) closeOverlay();
    };
    $("stage").appendChild(el);
    return el;
  }

  /**
   * FILTER — selection filter dialog. The checked entity types are the only
   * ones picking, window and crossing selection can land on (the `visible`
   * predicate honours `typeFilter`). FILTER CLEAR resets.
   *
   * A18: property criteria sit on top of the type filter, and the whole
   * filter state can be saved under a name and applied or deleted later
   * (named filters persist per drawing, like A16 layer states). The same
   * state is what FILTER <name> / FILTER SAVE <name> use on the command
   * line.
   *
   * 2D-15: the criteria are a condition tree — groups combine criteria
   * (and nested groups) with AND or OR — instead of a flat AND list.
   */
  function applyFilterState(types: Set<string>, tree: Sel18.FilterNode | null): void {
    typeFilter = new Set(types);
    propFilter = tree ? Sel18.cloneFilterNode(tree) : null;
    // Deselect anything the filter now excludes.
    for (const i of [...sel]) {
      if (!ents[i] || !visible(ents[i])) sel.delete(i);
    }
    updateStatus();
    draw();
  }

  function saveNamedFilter(name: string, types: Set<string>, tree: Sel18.FilterNode | null): boolean {
    const k = name.trim();
    if (!k || k.length > 100) {
      logCmd("FILTER: give the named filter a name (up to 100 characters).");
      return false;
    }
    namedFilters.set(k, { name: k, types: [...types], tree: tree ? Sel18.cloneFilterNode(tree) : null });
    scheduleSessionSave();
    const n = Sel18.countFilterCriteria(tree);
    logCmd(`FILTER: saved named filter "${k}" (${types.size ? [...types].join(", ") : "all types"}${n ? ` + ${n} criteri${n === 1 ? "on" : "a"}` : ""}).`);
    return true;
  }

  /**
   * A18: QSELECT dialog. Bare QSELECT opens it; the command-line form
   * (QSELECT ALL · TYPE · LAYER · …) still works. Object type scopes
   * the property list; the operator list follows the property kind.
   * Apply runs the criterion through Sel18.applyQSelect and closes.
   */
  function openQSelectDialog(): void {
    const counts = new Map<string, number>();
    for (const e of ents) counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
    const types = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
    const panel = openOverlay(`
      <b style="font-size:15px;color:#38bdf8">Quick Select (QSELECT)</b>
      <div style="font-size:11px;color:#9aa4b2;margin:4px 0 12px">Pick objects by type and one property. Include starts a new selection set from the matches, Exclude removes the matches from the whole drawing, Append adds them to the current selection.</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <div>
          <label style="font-size:11px;color:#94a3b8;display:block;margin-bottom:4px">Object Type:</label>
          <select data-r="qs-type" style="width:100%;background:#0e1017;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:4px">
            <option value="ALL">All</option>
            ${types.map((t) => `<option value="${t}">${t}</option>`).join("")}
          </select>
        </div>
        <div>
          <label style="font-size:11px;color:#94a3b8;display:block;margin-bottom:4px">Property:</label>
          <select data-r="qs-prop" style="width:100%;background:#0e1017;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:4px"></select>
        </div>
        <div>
          <label style="font-size:11px;color:#94a3b8;display:block;margin-bottom:4px">Operator:</label>
          <select data-r="qs-op" style="width:100%;background:#0e1017;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:4px"></select>
        </div>
        <div>
          <label style="font-size:11px;color:#94a3b8;display:block;margin-bottom:4px">Value:</label>
          <input data-r="qs-value" style="width:100%;background:#0e1017;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:4px">
        </div>
      </div>
      <div style="margin-top:14px;font-size:11px;color:#94a3b8">How to apply:</div>
      <div style="display:flex;gap:16px;margin-top:4px;font-size:12px">
        <label style="display:flex;gap:6px;align-items:center"><input type="radio" name="qs-mode" value="include" checked>Include in new selection set</label>
        <label style="display:flex;gap:6px;align-items:center"><input type="radio" name="qs-mode" value="exclude">Exclude from new selection set</label>
        <label style="display:flex;gap:6px;align-items:center"><input type="radio" name="qs-mode" value="append">Append to current selection set</label>
      </div>
      <div data-r="qs-error" style="font-size:11px;color:#f87171;min-height:14px;margin-top:8px"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px">
        <button data-r="qs-cancel" style="padding:6px 10px">Cancel</button>
        <button data-r="qs-apply" style="padding:6px 12px;background:#0284c7;color:white;border:0;border-radius:4px">Apply</button>
      </div>
    `);
    const typeSel = panel.querySelector<HTMLSelectElement>("[data-r=qs-type]");
    const propSel = panel.querySelector<HTMLSelectElement>("[data-r=qs-prop]");
    const opSel = panel.querySelector<HTMLSelectElement>("[data-r=qs-op]");
    const valInput = panel.querySelector<HTMLInputElement>("[data-r=qs-value]");
    const refreshProps = (): void => {
      if (!typeSel || !propSel) return;
      const props = Sel18.propertiesForType(typeSel.value);
      propSel.innerHTML = props.map((p) => `<option value="${p.id}">${p.label}</option>`).join("");
      refreshOps();
    };
    const refreshOps = (): void => {
      if (!propSel || !opSel) return;
      const def = Sel18.propertyDef(propSel.value);
      opSel.innerHTML = Sel18.operatorsForKind(def?.kind ?? "string")
        .map((o) => `<option value="${o}">${o === "contains" ? "contains" : o === "not-contains" ? "does not contain" : o}</option>`).join("");
      if (valInput) valInput.placeholder = def?.placeholder ?? "value";
    };
    typeSel?.addEventListener("change", refreshProps);
    propSel?.addEventListener("change", refreshOps);
    refreshProps();
    panel.querySelector("[data-r=qs-cancel]")?.addEventListener("click", closeOverlay);
    panel.querySelector("[data-r=qs-apply]")?.addEventListener("click", () => {
      const err = panel.querySelector("[data-r=qs-error]");
      const criterion = Sel18.sanitizeCriterion({ property: propSel?.value, operator: opSel?.value, value: valInput?.value ?? "" });
      if (!criterion) {
        if (err) err.textContent = "That value does not work for this property — check the operator and the value (numbers need digits; colours need an ACI number, #RRGGBB or BYLAYER).";
        return;
      }
      const mode = (panel.querySelector<HTMLInputElement>("input[name=qs-mode]:checked")?.value ?? "include") as Sel18.QSelectApplyMode;
      let candidates = ents.map((_, i) => i).filter((i) => visible(ents[i]));
      // The Object Type scopes the match, not just the property list
      // (AutoCAD: QSELECT with a type only ever returns that type).
      const type = typeSel?.value ?? "ALL";
      if (type !== "ALL") candidates = candidates.filter((i) => ents[i].type === type);
      const ids = Sel18.applyQSelect(ents, candidates, criterion, mode, sel);
      setSel(ids);
      logCmd(`QSELECT ${type === "ALL" ? "" : type + " "}${criterion.property} ${criterion.operator} ${criterion.value} (${mode}): ${ids.length} object(s) selected.`);
      closeOverlay();
    });
  }

  function openTypeFilterDialog(): void {
    const counts = new Map<string, number>();
    for (const e of ents) counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
    const types = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    // 2D-15: the dialog edits a working copy of the compound filter tree;
    // Apply commits it. The root is always a group; a lone stored
    // criterion is wrapped in one, and an empty filter is an empty group.
    type FilterGroup = Extract<Sel18.FilterNode, { kind: "group" }>;
    const asGroup = (node: Sel18.FilterNode | null): FilterGroup => {
      if (node && node.kind === "group") return node;
      const root: FilterGroup = { kind: "group", operator: "AND", children: [] };
      if (node) root.children.push(node);
      return root;
    };
    const root = asGroup(propFilter ? Sel18.cloneFilterNode(propFilter) : null);
    const propOptions = Sel18.ALL_FILTER_PROPERTIES.map((p) => `<option value="${p.id}">${p.label}</option>`).join("");
    const opOptions = (kind: Sel18.PropertyKind): string =>
      Sel18.operatorsForKind(kind).map((o) => `<option value="${o}">${o === "contains" ? "contains" : o === "not-contains" ? "does not contain" : o}</option>`).join("");
    const panel = openOverlay(`
      <b style="font-size:15px;color:#38bdf8">Selection Filter (FILTER)</b>
      <div style="font-size:11px;color:#9aa4b2;margin:4px 0 12px">Only the checked types are selectable — clicking and window/crossing selection both honour the filter. Property criteria narrow it further: a group matches when every criterion matches (AND) or any one matches (OR), and groups nest. Clear it to select everything again.</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px 18px">
        ${types.map(([t, n]) => `<label style="display:flex;gap:8px;align-items:center;padding:7px;border:1px solid #293548;border-radius:6px"><input type="checkbox" data-filter-type="${t}" ${typeFilter.has(t) ? "checked" : ""}><span>${t} <small style="color:#94a3b8">(${n})</small></span></label>`).join("") || "<div style='color:#94a3b8;font-size:12px'>The drawing is empty — place objects first.</div>"}
      </div>
      <div style="margin-top:16px;font-size:12px;font-weight:600;color:#e8eaf0">Property criteria (AND / OR groups)</div>
      <div data-r="filter-tree" style="margin-top:4px"></div>
      <div style="margin-top:16px;font-size:12px;font-weight:600;color:#e8eaf0">Named filters</div>
      <div style="display:flex;gap:6px;margin-top:6px">
        <input data-r="filter-name" placeholder="Filter name" style="flex:1;background:#0e1017;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:4px">
        <button data-r="filter-save" style="padding:5px 10px">Save Filter</button>
      </div>
      <div data-r="filter-named" style="margin-top:6px"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px">
        <button data-r="filter-clear" style="padding:6px 10px">Clear Filter</button>
        <button data-r="filter-apply" style="padding:6px 12px;background:#0284c7;color:white;border:0;border-radius:4px">Apply</button>
      </div>
    `);
    const readChecked = (): Set<string> => {
      const next = new Set<string>();
      panel.querySelectorAll<HTMLInputElement>("[data-filter-type]").forEach((i) => {
        if (i.checked && i.dataset.filterType) next.add(i.dataset.filterType);
      });
      return next;
    };
    // Nodes are addressed by a dotted path of child indices from the root
    // ("" = the root group itself); re-rendering rebuilds the DOM, so
    // handlers resolve their node fresh from the path each time.
    const nodeAt = (path: string): Sel18.FilterNode | null => {
      let node: Sel18.FilterNode = root;
      if (!path) return node;
      for (const part of path.split(".")) {
        if (node.kind !== "group") return null;
        const next: Sel18.FilterNode | undefined = node.children[Number(part)];
        if (!next) return null;
        node = next;
      }
      return node;
    };
    const removeAt = (path: string): void => {
      const parts = path.split(".");
      const idx = Number(parts.pop());
      const parent = nodeAt(parts.join("."));
      if (parent && parent.kind === "group" && Number.isInteger(idx)) parent.children.splice(idx, 1);
    };
    const MAX_DIALOG_DEPTH = 2;
    const groupHtml = (group: FilterGroup, depth: number, path: string): string => {
      const childHtml = group.children.map((child, i) => {
        const childPath = path ? `${path}.${i}` : `${i}`;
        if (child.kind === "criterion") {
          const def = Sel18.propertyDef(child.criterion.property);
          return `<div style="display:flex;gap:8px;align-items:center;padding:5px 8px;border:1px solid #293548;border-radius:6px;margin-top:4px"><span style="flex:1">${def?.label ?? child.criterion.property} ${child.criterion.operator} ${escapeHtml(child.criterion.value)}</span><button data-filter-criterion-remove="${childPath}" style="padding:2px 8px">✕</button></div>`;
        }
        return groupHtml(child, depth + 1, childPath);
      }).join("");
      return `<div data-r="filter-group-box" data-path="${path}" style="border:1px solid #293548;border-radius:6px;padding:8px;margin-top:6px;${depth > 0 ? "margin-inline-start:16px;background:#0d1117;" : ""}">
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
          <span style="font-size:11px;color:#94a3b8">${depth === 0 ? "Match" : "Group"}:</span>
          <select data-r="filter-group-op" data-path="${path}" style="background:#0e1017;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:4px">
            <option value="AND"${group.operator === "AND" ? " selected" : ""}>all of these (AND)</option>
            <option value="OR"${group.operator === "OR" ? " selected" : ""}>any of these (OR)</option>
          </select>
          ${depth < MAX_DIALOG_DEPTH ? `<button data-r="filter-add-subgroup" data-path="${path}" style="padding:4px 8px">+ Group</button>` : ""}
          ${depth > 0 ? `<button data-r="filter-remove-group" data-path="${path}" style="padding:4px 8px">✕ group</button>` : ""}
        </div>
        ${childHtml || `<div style="color:#94a3b8;font-size:11px;margin-top:4px">No criteria yet — add one below${depth === 0 ? ", or a subgroup to combine combinations" : ""}.</div>`}
        <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap">
          <select data-r="filter-picker-prop" data-path="${path}" style="background:#0e1017;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:4px">${propOptions}</select>
          <select data-r="filter-picker-op" data-path="${path}" style="background:#0e1017;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:4px"></select>
          <input data-r="filter-picker-value" data-path="${path}" placeholder="value" style="flex:1;min-width:120px;background:#0e1017;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:4px">
          <button data-r="filter-add-criterion" data-path="${path}" style="padding:5px 10px">Add</button>
        </div>
        <div data-r="filter-picker-error" data-path="${path}" style="font-size:11px;color:#f87171;min-height:14px;margin-top:2px"></div>
      </div>`;
    };
    const renderTree = (): void => {
      const box = panel.querySelector("[data-r=filter-tree]");
      if (!box) return;
      box.innerHTML = groupHtml(root, 0, "");
      box.querySelectorAll<HTMLSelectElement>("[data-r=filter-group-op]").forEach((sel) => {
        sel.addEventListener("change", () => {
          const g = nodeAt(sel.dataset.path ?? "");
          if (g && g.kind === "group") g.operator = sel.value as Sel18.FilterGroupOperator;
        });
      });
      box.querySelectorAll("[data-r=filter-add-subgroup]").forEach((b) => {
        b.addEventListener("click", () => {
          const g = nodeAt((b as HTMLElement).dataset.path ?? "");
          if (g && g.kind === "group") {
            g.children.push({ kind: "group", operator: "AND", children: [] });
            renderTree();
          }
        });
      });
      box.querySelectorAll("[data-r=filter-remove-group]").forEach((b) => {
        b.addEventListener("click", () => {
          removeAt((b as HTMLElement).dataset.path ?? "");
          renderTree();
        });
      });
      box.querySelectorAll("[data-filter-criterion-remove]").forEach((b) => {
        b.addEventListener("click", () => {
          removeAt((b as HTMLElement).dataset.filterCriterionRemove ?? "");
          renderTree();
        });
      });
      // One criterion picker per group; the operator list follows the
      // property kind, the same as the QSELECT dialog's picker.
      box.querySelectorAll("[data-r=filter-group-box]").forEach((gb) => {
        const path = (gb as HTMLElement).dataset.path ?? "";
        const propSel = gb.querySelector<HTMLSelectElement>("[data-r=filter-picker-prop]");
        const opSel = gb.querySelector<HTMLSelectElement>("[data-r=filter-picker-op]");
        const valInput = gb.querySelector<HTMLInputElement>("[data-r=filter-picker-value]");
        const refreshOps = (): void => {
          if (!propSel || !opSel) return;
          const def = Sel18.propertyDef(propSel.value);
          opSel.innerHTML = opOptions(def?.kind ?? "string");
          if (valInput) valInput.placeholder = def?.placeholder ?? "value";
        };
        propSel?.addEventListener("change", refreshOps);
        refreshOps();
        gb.querySelector("[data-r=filter-add-criterion]")?.addEventListener("click", () => {
          const err = gb.querySelector("[data-r=filter-picker-error]");
          const c = Sel18.sanitizeCriterion({ property: propSel?.value, operator: opSel?.value, value: valInput?.value ?? "" });
          if (!c) {
            if (err) err.textContent = "That value does not work for this property — check the operator and the value (numbers need digits; colours need an ACI number, #RRGGBB or BYLAYER).";
            return;
          }
          const g = nodeAt(path);
          if (g && g.kind === "group") {
            g.children.push({ kind: "criterion", criterion: c });
            if (valInput) valInput.value = "";
            renderTree();
          }
        });
      });
    };
    const renderNamed = (): void => {
      const box = panel.querySelector("[data-r=filter-named]");
      if (!box) return;
      const names = [...namedFilters.keys()].sort();
      box.innerHTML = names.length
        ? names.map((n) => {
            const f = namedFilters.get(n)!;
            const c = Sel18.countFilterCriteria(f.tree);
            const desc = Sel18.describeFilterTree(f.tree);
            return `<div style="display:flex;gap:8px;align-items:center;padding:5px 8px;border:1px solid #293548;border-radius:6px;margin-top:4px"><span style="flex:1">${escapeHtml(n)} <small style="color:#94a3b8">(${f.types.length ? f.types.join(", ") : "all types"}${c ? ` + ${c} criteri${c === 1 ? "on" : "a"}${desc ? `: ${escapeHtml(desc)}` : ""}` : ""})</small></span><button data-filter-apply-name="${escapeHtml(n)}" style="padding:2px 8px">Apply</button><button data-filter-delete-name="${escapeHtml(n)}" style="padding:2px 8px">Delete</button></div>`;
          }).join("")
        : `<div style="color:#94a3b8;font-size:11px;margin-top:4px">No saved filters yet.</div>`;
      box.querySelectorAll("[data-filter-apply-name]").forEach((b) => {
        b.addEventListener("click", () => {
          const f = namedFilters.get((b as HTMLElement).dataset.filterApplyName ?? "");
          if (!f) return;
          applyFilterState(new Set(f.types), f.tree);
          const n = Sel18.countFilterCriteria(f.tree);
          logCmd(`FILTER: applied named filter "${f.name}" (${f.types.length ? f.types.join(", ") : "all types"}${n ? ` + ${n} criteri${n === 1 ? "on" : "a"}` : ""}).`);
          closeOverlay();
        });
      });
      box.querySelectorAll("[data-filter-delete-name]").forEach((b) => {
        b.addEventListener("click", () => {
          const n = (b as HTMLElement).dataset.filterDeleteName ?? "";
          if (namedFilters.delete(n)) {
            scheduleSessionSave();
            logCmd(`FILTER: deleted named filter "${n}".`);
            renderNamed();
          }
        });
      });
    };
    renderTree();
    renderNamed();
    panel.querySelector("[data-r=filter-save]")?.addEventListener("click", () => {
      const nameInput = panel.querySelector<HTMLInputElement>("[data-r=filter-name]");
      if (saveNamedFilter(nameInput?.value ?? "", readChecked(), Sel18.sanitizeFilterNode(root))) {
        if (nameInput) nameInput.value = "";
        renderNamed();
      }
    });
    panel.querySelector("[data-r=filter-clear]")?.addEventListener("click", () => {
      typeFilter = new Set();
      propFilter = null;
      root.operator = "AND";
      root.children.length = 0;
      panel.querySelectorAll<HTMLInputElement>("[data-filter-type]").forEach((i) => { i.checked = false; });
      renderTree();
      logCmd("FILTER: selection filter cleared.");
      updateStatus();
      draw();
    });
    panel.querySelector("[data-r=filter-apply]")?.addEventListener("click", () => {
      const tree = Sel18.sanitizeFilterNode(root);
      applyFilterState(readChecked(), tree);
      const n = Sel18.countFilterCriteria(tree);
      logCmd(typeFilter.size || n
        ? `FILTER: selection filter active — only ${typeFilter.size ? [...typeFilter].join(", ") : "all types"}${n ? ` with ${n} propert${n === 1 ? "y" : "ies"}` : ""} selectable.`
        : "FILTER: no types checked — every object type is selectable.");
      closeOverlay();
    });
  }

  function openOsnapSettings(): void {
    const modes: Array<{ id: M.SnapKind; label: string; detail: string }> = [
      { id: "endpoint", label: "Endpoint", detail: "Line and polyline endpoints" },
      { id: "midpoint", label: "Midpoint", detail: "Middle of a line or polyline segment" },
      { id: "center", label: "Center", detail: "Circle and arc centers" },
      { id: "quadrant", label: "Quadrant", detail: "Circle and arc 0° / 90° / 180° / 270° points" },
      { id: "intersection", label: "Intersection", detail: "Crossings between supported line segments" },
      { id: "apparent", label: "Apparent Intersection", detail: "Crossings of two entities' extensions inside the aperture" },
      { id: "extension", label: "Extension", detail: "Points along a line or arc extended past its endpoint" },
      { id: "perpendicular", label: "Perpendicular", detail: "Projection from the last picked point" },
      { id: "tangent", label: "Tangent", detail: "Tangent snap candidates" },
      { id: "parallel", label: "Parallel", detail: "Parallel snap candidates" },
      { id: "nearest", label: "Nearest", detail: "Nearest point on supported geometry" },
      { id: "node", label: "Node", detail: "Point objects" },
      { id: "insertion", label: "Insertion", detail: "Block insertion points" },
      { id: "geometric-center", label: "Geometric Center", detail: "Centroid of a closed polyline or region" },
    ];
    const panel = openOverlay(`
      <b style="font-size:15px;color:#38bdf8">Object Snap Modes (OSNAPSET)</b>
      <div style="font-size:11px;color:#9aa4b2;margin:4px 0 12px">Choose the snap types used while drafting. F3 switches object snapping on or off.</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px 18px">
        ${modes.map((mode) => `<label style="display:flex;gap:8px;align-items:flex-start;padding:7px;border:1px solid #293548;border-radius:6px"><input type="checkbox" data-snap-mode="${mode.id}" ${snapModes.has(mode.id) ? "checked" : ""} style="margin-top:3px"><span><b>${mode.label}</b><br><small style="color:#94a3b8">${mode.detail}</small></span></label>`).join("")}
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px">
        <button data-r="snap-all" style="padding:6px 10px">All</button>
        <button data-r="snap-none" style="padding:6px 10px">None</button>
        <button data-r="snap-default" style="padding:6px 10px">Defaults</button>
        <button data-r="snap-close" style="padding:6px 12px;background:#0284c7;color:white;border:0;border-radius:4px">Done</button>
      </div>
    `);
    const refresh = (next: M.SnapKind[]): void => {
      snapModes.clear();
      for (const mode of next) snapModes.add(mode);
      panel.querySelectorAll<HTMLInputElement>("[data-snap-mode]").forEach((input) => {
        input.checked = snapModes.has(input.dataset.snapMode as M.SnapKind);
      });
      updateStatus();
      draw();
    };
    panel.querySelectorAll<HTMLInputElement>("[data-snap-mode]").forEach((input) => {
      input.addEventListener("change", () => {
        const mode = input.dataset.snapMode as M.SnapKind;
        if (!modes.some((candidate) => candidate.id === mode)) return;
        if (input.checked) snapModes.add(mode);
        else snapModes.delete(mode);
        updateStatus();
        draw();
      });
    });
    panel.querySelector("[data-r=snap-all]")?.addEventListener("click", () => refresh(M.ALL_SNAPS));
    panel.querySelector("[data-r=snap-none]")?.addEventListener("click", () => refresh([]));
    // A15: Defaults used to refresh ALL_SNAPS — identical to All, so it
    // never restored the defaults. It restores DEFAULT_SNAP_MODES now.
    panel.querySelector("[data-r=snap-default]")?.addEventListener("click", () => refresh(M.DEFAULT_SNAP_MODES));
    panel.querySelector("[data-r=snap-close]")?.addEventListener("click", closeOverlay);
  }

  function openUnitsDialog(): void {
    // Real, applied state: Length Type drives the same display-unit state the
    // settings bar uses; Precision drives the live coordinate readout.
    const panel = openOverlay(`
      <b style="font-size:15px;color:#38bdf8">drawing workspace Drawing Units (UNITS)</b>
      <div style="font-size:11px;color:#94a3b8;margin-top:4px">Applies to the status-bar coordinates and property readouts.</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:14px">
        <div>
          <label style="font-size:11px;color:#94a3b8;display:block;margin-bottom:4px">Length Type:</label>
          <select data-r="un-type" style="width:100%;background:#0e1017;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:4px">
            <option>Decimal</option><option>Architectural</option><option>Engineering</option>
          </select>
        </div>
        <div>
          <label style="font-size:11px;color:#94a3b8;display:block;margin-bottom:4px">Precision:</label>
          <select data-r="un-prec" style="width:100%;background:#0e1017;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:4px">
            <option>0.0000</option><option>0.00</option><option>0.000000</option>
          </select>
        </div>
      </div>
      <div style="margin-top:16px;display:flex;justify-content:flex-end;gap:8px">
        <button data-r="un-close" style="padding:5px 14px;background:#0284c7;color:white;border:none;border-radius:4px">OK</button>
      </div>
    `);
    const typeSel = panel.querySelector<HTMLSelectElement>("[data-r=un-type]");
    const precSel = panel.querySelector<HTMLSelectElement>("[data-r=un-prec]");
    if (typeSel) typeSel.value = M.lengthTypeForDisplayUnit(du);
    if (precSel) {
      const match = ["0.0000", "0.00", "0.000000"].find((p) => M.coordDigitsForPrecisionLabel(p) === coordDigits);
      if (match) precSel.value = match;
    }
    panel.querySelector("[data-r=un-close]")?.addEventListener("click", () => {
      if (typeSel) du = M.displayUnitForLengthType(typeSel.value);
      if (precSel) coordDigits = M.coordDigitsForPrecisionLabel(precSel.value);
      showProps();
      updateStatus();
      logCmd(`UNITS: display ${du}, coordinate precision ${coordDigits} decimals.`);
      closeOverlay();
    });
  }

  function showSelectionList(): void {
    if (!sel.size) {
      logCmd("Command: LIST — Select objects first.");
      return;
    }
    let totalLen = 0;
    const rows: string[] = [];
    for (const i of sel) {
      const e = ents[i];
      if (!e) continue;
      const met = M.entityMetrics(e);
      if (met.length != null) totalLen += met.length;
      rows.push(
        `<tr><td>${i}</td><td>${escapeHtml(e.type)}</td><td>${escapeHtml(e.layer)}</td><td style="text-align:end">${
          met.length != null ? escapeHtml(fmt(met.length)) : "—"
        }</td></tr>`,
      );
    }
    const panel = openOverlay(`
      <b style="font-size:14px;color:#38bdf8">drawing workspace Database Entity List (LIST)</b><br>
      <span style="color:#9aa4b2">${sel.size} objects selected · Total length: ${escapeHtml(fmt(totalLen))}</span>
      <table style="width:100%;margin-top:10px;font-size:12px">
        <thead><tr style="color:#9aa4b2;text-align:start"><th>#</th><th>Type</th><th>Layer</th><th style="text-align:end">Length</th></tr></thead>
        <tbody>${rows.join("")}</tbody>
      </table>
      <div style="margin-top:14px"><button data-r="rep-close" style="padding:6px 14px">Close</button></div>
    `);
    panel.querySelector("[data-r=rep-close]")?.addEventListener("click", closeOverlay);
  }

  function toggleHelp(): void {
    if (helpEl) {
      closeOverlay();
      return;
    }
    const panel = openOverlay(`
      <b style="font-size:15px;color:#38bdf8">drawing workspace Command &amp; Shortcut Guide</b>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:12px;font-size:12px">
        <div>
          <b style="color:#f8fafc">Modify Commands:</b><br>
          • <b>M / MOVE</b> — Move selected objects (base point → displacement)<br>
          • <b>CO / COPY</b> — Copy objects, click repeatedly for multiple copies<br>
          • <b>RO / ROTATE</b> — Rotate about a base point (drag or type angle)<br>
          • <b>MI / MIRROR</b> — Mirror about a 2-point axis (Y erases sources)<br>
          • <b>SC / SCALE</b> — Scale about a base point (drag or type factor)<br>
          • <b>O / OFFSET</b> — Parallel copy: distance → object → side<br>
          • <b>E / ERASE</b> — Delete selected entities<br>
          • <b>U / UNDO</b> — Undo (Ctrl+Z) · <b>REDO</b> — Redo (Ctrl+Y)<br>
        </div>
        <div>
          <b style="color:#f8fafc">Modify Tips:</b><br>
          • Select objects first, then run the command (noun–verb)<br>
          • Right-click or Enter finishes the Select objects stage<br>
          • Numeric input (angle / factor / distance) is typed in the command line<br>
          • Yellow dashed ghost previews every transform before you click<br>
          • <b>F3</b> — Object Snap ON/OFF · <b>OSNAPSET</b> configures snap modes<br>
          • <b>F9</b> — Snap to grid ON/OFF · <b>SNAPUNIT</b> sets the grid spacing<br>
          • <b>F8</b> — Ortho mode ON/OFF<br>
          • <b>F10</b> — Polar tracking ON/OFF · <b>POLARANG</b> sets the angle increment<br>
          • <b>F12</b> — Dynamic Input HUD ON/OFF<br>
          • <b>QMEASURE</b> — Live length, area, radius and angle under the cursor<br>
          • <b>LA / LAYER</b> — Layer Properties Manager<br>
        </div>
      </div>
      <div style="margin-top:14px;text-align:end"><button data-r="help-close" style="padding:6px 14px">OK</button></div>
    `);
    panel.querySelector("[data-r=help-close]")?.addEventListener("click", closeOverlay);
  }

  /* ── Dimension Style Manager (DIMSTYLE) ─────────────────────────────── */
  /**
   * AutoCAD's -DIMSTYLE command-line form over the fields this editor carries:
   *   DIMSTYLE ?                         list every style and its fields
   *   DIMSTYLE <name>                    make an existing style current
   *   DIMSTYLE SET <name> <field> <val>  edit one field
   * Fields: TH|TEXTHEIGHT, AR|TICK, PR|DEC, SUF|SUFFIX, LF|FACTOR, COLOR.
   * A change applies to dimensions placed afterwards; DIMUPDATE restyles a
   * selection that is already on the drawing.
   */
  function dimStyleCmd(args: string[]): void {
    const fields = "TH, AR, PR, SUF, LF, COLOR, ARROW, ARROW1, ARROW2, SAH, EXO, EXE, GAP, TOL, DIMTOL, DIMLIM, DIMTP, DIMTM, DIMALT, DIMALTU, DIMALTF, DIMALTD or DIMAPOST";
    const fmt = (st: DIM.DimStyle): string => {
      // heads1/heads2 come from the same resolver the drawing uses, so the
      // report and the two ends on the drawing cannot disagree.
      const ends = DIM.dimArrowEnds(st);
      return `${st.name}: text ${st.textHeight}, tick ${st.arrowSize}, dec ${st.precision}, suffix "${st.suffix}", factor ${st.linearScale}${st.colorAci != null ? `, colour ${st.colorAci}` : ""}` +
      `, heads ${st.arrowType ?? "tick"}, exo ${st.extOffset ?? 0}, exe ${st.extExtend ?? "auto"}, gap ${st.textGap ?? "auto"}` +
      `, separate ${st.arrowSeparate ? "on" : "off"}, heads1 ${ends.first}, heads2 ${ends.second}` +
      (st.tolerance ? `, tol ${st.tolerance.mode}, upper ${st.tolerance.upper}, lower ${st.tolerance.lower}` : "") +
      (st.alternate ? `, alt ${st.alternate.enabled ? "on" : "off"} ${st.alternate.format ?? "decimal"} ×${st.alternate.factor} @${st.alternate.precision}${st.alternate.zeroSuppress ? ` zeros ${st.alternate.zeroSuppress}` : ""}${st.alternate.rounding ? ` round ${st.alternate.rounding}` : ""}${st.alternate.suffix ? ` "${st.alternate.suffix}"` : ""}` : "");
    };
    const head = (args[0] ?? "").toUpperCase();
    if (head === "?") {
      if (!dimStyleList.length) { logCmd("DIMSTYLE: no styles."); return; }
      for (const st of dimStyleList) logCmd(`${st.name === currentDimStyleName ? "* " : "  "}${fmt(st)}`);
      logCmd(`DIMSTYLE: ${dimStyleList.length} style${dimStyleList.length === 1 ? "" : "s"} (* = current).`);
      return;
    }
    if (head === "SET") {
      const name = args[1] ?? "";
      const field = (args[2] ?? "").toUpperCase();
      const value = args.slice(3).join(" ");
      const style = dimStyleList.find((st) => st.name.toLowerCase() === name.toLowerCase());
      if (!style) { logCmd(`DIMSTYLE: no style "${name}" — DIMSTYLE ? lists them.`); return; }
      if (!field) { logCmd(`DIMSTYLE SET: give a field: ${fields}.`); return; }
      const num = (v: string): number | null => {
        const n = Number(String(v).replace(",", "."));
        return Number.isFinite(n) ? n : null;
      };
      const currentTolerance = (): DIM.DimTolerance => style.tolerance ?? { mode: "none", upper: 0, lower: 0 };
      const activeTolerance = (t: DIM.DimTolerance): DIM.DimTolerance => ({ ...t, mode: t.upper === t.lower ? "symmetrical" : "deviation" });
      switch (field) {
        case "TOL": case "TOLERANCE": {
          const mode = value.trim().toLowerCase();
          if (mode !== "none" && mode !== "symmetrical" && mode !== "deviation" && mode !== "limits") {
            logCmd("DIMSTYLE SET TOL: use NONE, SYMMETRICAL, DEVIATION or LIMITS."); return;
          }
          const t = currentTolerance();
          const lower = mode === "symmetrical" ? t.upper : t.lower;
          style.tolerance = { ...t, mode: mode === "deviation" && t.upper === lower ? "symmetrical" : mode, lower };
          break;
        }
        case "DIMTOL": case "DIMLIM": {
          const v = value.trim().toUpperCase();
          if (v !== "0" && v !== "1" && v !== "OFF" && v !== "ON") {
            logCmd(`DIMSTYLE SET ${field}: use 0 (OFF) or 1 (ON).`); return;
          }
          const on = v === "1" || v === "ON";
          const t = currentTolerance();
          style.tolerance = field === "DIMTOL"
            ? on ? activeTolerance(t) : t.mode === "limits" ? t : { ...t, mode: "none" }
            : { ...t, mode: on ? "limits" : t.mode === "limits" ? "none" : t.mode };
          break;
        }
        case "DIMTP": case "DIMTM": {
          const input = value.trim();
          const n = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(input) ? num(input) : null;
          if (n == null) { logCmd(`DIMSTYLE SET ${field}: enter a signed number in the dimension's units.`); return; }
          const t = { ...currentTolerance() };
          if (field === "DIMTP") {
            // A symmetrical tolerance is one value shown on both sides, so the
            // plus side keeps them in step instead of leaving a +5/−0 pair.
            t.upper = n;
            if (t.mode === "symmetrical") t.lower = n;
          } else {
            // DIMTM sets the minus side on its own: giving it a different value
            // is how an asymmetric deviation is written, in AutoCAD too.
            t.lower = n;
            if (t.mode === "symmetrical" && t.lower !== t.upper) t.mode = "deviation";
          }
          style.tolerance = t;
          break;
        }
        case "TH": case "TEXTHEIGHT": {
          const n = num(value);
          if (n == null || n <= 0) { logCmd("DIMSTYLE SET TH: text height must be a positive number."); return; }
          style.textHeight = n; break;
        }
        case "AR": case "TICK": case "ARROWSIZE": {
          const n = num(value);
          if (n == null || n < 0) { logCmd("DIMSTYLE SET AR: tick size must be zero or positive."); return; }
          style.arrowSize = n; break;
        }
        case "ARROW": case "ARROWTYPE": case "BLK": case "DIMBLK": {
          const option = value.trim().toLowerCase().replace(/[\s_]+/g, "-").replace(/^-/, "");
          const form = option === "." || option === "closed-filled" ? "arrow" : option === "closedblank" ? "closed-blank" : option;
          if (form !== "tick" && form !== "arrow" && form !== "dot" && form !== "open" && form !== "closed-blank" && form !== "none") {
            logCmd("DIMSTYLE SET ARROW: use TICK, ARROW, DOT, OPEN, CLOSED-BLANK or NONE."); return;
          }
          style.arrowType = form; break;
        }
        case "ARROW1": case "AR1": case "DIMBLK1":
        case "ARROW2": case "AR2": case "DIMBLK2": {
          const option = value.trim().toLowerCase().replace(/[\s_]+/g, "-").replace(/^-/, "");
          const form = option === "." || option === "closed-filled" ? "arrow" : option === "closedblank" ? "closed-blank" : option;
          if (form !== "tick" && form !== "arrow" && form !== "dot" && form !== "open" && form !== "closed-blank" && form !== "none") {
            logCmd(`DIMSTYLE SET ${field}: use TICK, ARROW, DOT, OPEN, CLOSED-BLANK or NONE.`); return;
          }
          // A form set while DIMSAH is off is kept, not thrown away: DIMSAH only
          // decides whether the ends draw their own forms.
          if (field === "ARROW1" || field === "AR1" || field === "DIMBLK1") style.arrowType1 = form;
          else style.arrowType2 = form;
          break;
        }
        case "SAH": case "DIMSAH": case "SEPARATE": {
          const v = value.trim().toUpperCase();
          if (v !== "0" && v !== "1" && v !== "OFF" && v !== "ON") {
            logCmd("DIMSTYLE SET DIMSAH: use 0 (OFF) or 1 (ON)."); return;
          }
          style.arrowSeparate = v === "1" || v === "ON";
          break;
        }
        case "EXO": case "DIMEXO": case "EXTOFFSET":
        case "EXE": case "DIMEXE": case "EXTEXTEND":
        case "GAP": case "DIMGAP": case "TEXTGAP": {
          const key = /EXO|OFFSET/.test(field) ? "extOffset" : /EXE|EXTEND/.test(field) ? "extExtend" : "textGap";
          const input = value.trim();
          if (input.toUpperCase() === "AUTO") { delete style[key]; break; }
          const n = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(input) ? num(input) : null;
          if (n == null || n < 0) { logCmd(`DIMSTYLE SET ${field}: enter a non-negative number in drawing units, or AUTO.`); return; }
          style[key] = n; break;
        }
        case "PR": case "DEC": case "PRECISION": {
          const n = num(value);
          if (n == null || n < 0 || n > DIM.MAX_DIM_PRECISION || Math.round(n) !== n) { logCmd(`DIMSTYLE SET PR: decimals must be a whole number 0-${DIM.MAX_DIM_PRECISION}.`); return; }
          style.precision = n; break;
        }
        case "SUF": case "SUFFIX":
          style.suffix = value;
          break;
        case "ALT": case "DIMALT": {
          const v = value.trim().toUpperCase();
          if (v !== "0" && v !== "1" && v !== "OFF" && v !== "ON") {
            logCmd("DIMSTYLE SET DIMALT: use 0 (OFF) or 1 (ON)."); return;
          }
          const enabled = v === "1" || v === "ON";
          style.alternate = { ...(style.alternate ?? { enabled, factor: 1, precision: 2, suffix: "" }), enabled };
          break;
        }
        case "ALTU": case "DIMALTU": case "ALTFORMAT": {
          const key = value.trim().toUpperCase();
          const byName: Record<string, DIM.DimLengthFormat> = {
            "1": "scientific", SCIENTIFIC: "scientific", SCI: "scientific",
            "2": "decimal", DECIMAL: "decimal", DEC: "decimal",
            "3": "engineering", ENGINEERING: "engineering", ENG: "engineering",
            "4": "architectural", "6": "architectural", ARCHITECTURAL: "architectural", ARCH: "architectural",
            "5": "fractional", "7": "fractional", FRACTIONAL: "fractional", FRAC: "fractional",
          };
          const format = byName[key];
          if (!format) {
            logCmd("DIMSTYLE SET DIMALTU: use SCIENTIFIC, DECIMAL, ENGINEERING, ARCHITECTURAL or FRACTIONAL (or 1-7; the Windows desktop form 8 is not carried)."); return;
          }
          style.alternate = { ...(style.alternate ?? { enabled: false, factor: 1, precision: 2, suffix: "" }), format };
          break;
        }
        case "ALTZ": case "DIMALTZ": {
          const v = value.trim().toUpperCase();
          const byName: Record<string, number> = { "0": 0, OFF: 0, NONE: 0, "8": 8, LEADING: 8, "12": 12, TRAILING: 12, "4": 4, BOTH: 4 };
          const code = byName[v];
          if (code === undefined) { logCmd("DIMSTYLE SET DIMALTZ: use OFF, LEADING, TRAILING, BOTH, or 0/8/12/4."); return; }
          style.alternate = { ...(style.alternate ?? { enabled: false, factor: 1, precision: 2, suffix: "" }), zeroSuppress: code };
          break;
        }
        case "ALTRND": case "DIMALTRND": case "ALTROUND": {
          const n = num(value);
          if (n == null || n < 0) { logCmd("DIMSTYLE SET DIMALTRND: the rounding value must be zero or positive."); return; }
          style.alternate = { ...(style.alternate ?? { enabled: false, factor: 1, precision: 2, suffix: "" }), rounding: n };
          break;
        }
        case "ALTF": case "DIMALTF": case "ALTFACTOR": {
          const n = num(value);
          if (n == null || n <= 0) { logCmd("DIMSTYLE SET DIMALTF: the alternate multiplier must be positive."); return; }
          style.alternate = { ...(style.alternate ?? { enabled: false, precision: 2, suffix: "" }), factor: n };
          break;
        }
        case "ALTD": case "DIMALTD": case "ALTPR": {
          const n = num(value);
          if (n == null || n < 0 || n > DIM.MAX_DIM_PRECISION || Math.round(n) !== n) { logCmd(`DIMSTYLE SET DIMALTD: decimals must be a whole number 0-${DIM.MAX_DIM_PRECISION}.`); return; }
          style.alternate = { ...(style.alternate ?? { enabled: false, factor: 1, suffix: "" }), precision: n };
          break;
        }
        case "ALTS": case "ALTSUF": case "DIMAPOST": {
          const suffix = value.trim() === "." ? "" : value;
          style.alternate = { ...(style.alternate ?? { enabled: false, factor: 1, precision: 2 }), suffix };
          break;
        }
        case "LF": case "FACTOR": case "DIMLFAC": {
          const n = num(value);
          if (n == null || n <= 0) { logCmd("DIMSTYLE SET LF: the factor must be positive."); return; }
          style.linearScale = n; break;
        }
        case "COLOR": case "COLOUR": {
          if (!value || /^(BYLAYER|NONE|OFF)$/i.test(value)) { style.colorAci = undefined; break; }
          const n = num(value);
          if (n == null || n < 0 || n > 256 || Math.round(n) !== n) { logCmd("DIMSTYLE SET COLOR: give an ACI number 0-256, or BYLAYER."); return; }
          style.colorAci = n; break;
        }
        default:
          logCmd(`DIMSTYLE SET: unknown field "${field}". Use ${fields}.`);
          return;
      }
      logCmd(`${fmt(style)} — applies to dimensions placed from now on (DIMUPDATE restyles a selection).`);
      return;
    }
    const wanted = args[0] ?? "";
    const style = dimStyleList.find((st) => st.name.toLowerCase() === wanted.toLowerCase());
    if (!style) {
      logCmd(`DIMSTYLE: no style "${wanted}" — ${dimStyleList.map((st) => st.name).join(", ") || "none defined"}.`);
      return;
    }
    currentDimStyleName = style.name;
    logCmd(`DIMSTYLE: current style is "${style.name}" (${fmt(style)}).`);
  }

  function openDimStyleManager(): void {
    if (!doc) return;
    const style = currentDimStyle();
    const tolerance = style.tolerance ?? { mode: "none", upper: 0, lower: 0 };
    const rows = dimStyleList.map((s) =>
      `<tr data-style="${escapeHtml(s.name)}" style="cursor:pointer;background:${s.name === currentDimStyleName ? "#0e3a4a" : "transparent"}">
        <td style="padding:4px 8px;${s.name === currentDimStyleName ? "color:#38bdf8;font-weight:700" : ""}">${escapeHtml(s.name)}${s.name === currentDimStyleName ? " ◀ current" : ""}</td>
        <td style="padding:4px 8px;text-align:end">${s.textHeight}</td>
        <td style="padding:4px 8px;text-align:end">${s.arrowSize || "auto"}</td>
        <td style="padding:4px 8px">${s.arrowType ?? "tick"}</td>
        <td style="padding:4px 8px;text-align:end">${s.precision}</td>
        <td style="padding:4px 8px">${escapeHtml(s.suffix || "—")}</td>
        <td style="padding:4px 8px;text-align:end">${s.linearScale}</td>
      </tr>`,
    ).join("");
    const panel = openOverlay(`
      <b style="font-size:15px;color:#38bdf8">Dimension Style Manager</b>
      <div style="font-size:11px;color:#9aa4b2;margin-top:2px">Styles drive every associative dimension — applying a style re-renders and re-measures its dimensions.</div>
      <table style="width:100%;border-collapse:collapse;margin-top:10px;font-size:12px;border:1px solid #2a3340">
        <thead><tr style="color:#9aa4b2;text-align:start"><th style="padding:4px 8px">Style</th><th style="padding:4px 8px;text-align:end">Text ht</th><th style="padding:4px 8px;text-align:end">Tick</th><th style="padding:4px 8px">Form</th><th style="padding:4px 8px;text-align:end">Dec</th><th style="padding:4px 8px">Suffix</th><th style="padding:4px 8px;text-align:end">Factor</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div style="display:grid;grid-template-columns:auto 1fr;gap:8px 14px;margin-top:12px;align-items:center;font-size:12px">
        <label>Text height:</label><input data-d="th" type="number" min="0.1" step="0.5" value="${style.textHeight}" style="width:110px">
        <label>Tick size:</label><input data-d="ar" type="number" min="0" step="0.5" value="${style.arrowSize}" style="width:110px" title="0 = derive from text height">
        <label>Decimals:</label><select data-d="pr">${Array.from({ length: DIM.MAX_DIM_PRECISION + 1 }, (_, p) => p).map((p) => `<option ${p === style.precision ? "selected" : ""}>${p}</option>`).join("")}</select>
        <label>Suffix:</label><input data-d="suf" type="text" value="${escapeHtml(style.suffix)}" style="width:110px" placeholder='e.g. " mm"'>
        <label>Factor (DIMLFAC):</label><input data-d="lf" type="number" min="0.0001" step="0.1" value="${style.linearScale}" style="width:110px">
        <label>Arrowheads:</label><span style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><select data-d="at" title="DIMBLK — both ends, and the first end when separate ends is on">${[["tick", "Tick (architectural)"], ["arrow", "Closed filled"], ["dot", "Dot"], ["open", "Open"], ["closed-blank", "Closed blank"], ["none", "None"]].map(([v, l]) => `<option value="${v}" ${(style.arrowType ?? "tick") === v ? "selected" : ""}>${l}</option>`).join("")}</select><label style="display:flex;gap:4px;align-items:center;white-space:nowrap" title="DIMSAH — the second end draws its own form"><input data-d="sah" type="checkbox" ${style.arrowSeparate ? "checked" : ""}> separate ends</label><span style="color:#9aa4b2;white-space:nowrap">second end:</span><select data-d="at2" title="DIMBLK2 — the second end's form, used when separate ends is on">${[["tick", "Tick (architectural)"], ["arrow", "Closed filled"], ["dot", "Dot"], ["open", "Open"], ["closed-blank", "Closed blank"], ["none", "None"]].map(([v, l]) => `<option value="${v}" ${(style.arrowType2 ?? "tick") === v ? "selected" : ""}>${l}</option>`).join("")}</select></span>
        <label>Ext. line offset (DIMEXO):</label><input data-d="exo" type="number" min="0" step="0.5" value="${style.extOffset ?? 0}" style="width:110px" title="Gap between the measured point and its extension line">
        <label>Ext. line beyond dim (DIMEXE):</label><input data-d="exe" type="number" min="0" step="0.5" value="${style.extExtend ?? ""}" placeholder="auto" style="width:110px">
        <label>Text gap (DIMGAP):</label><input data-d="gap" type="number" min="0" step="0.5" value="${style.textGap ?? ""}" placeholder="auto" style="width:110px">
        <label>Tolerance method:</label><select data-d="tol">${[ ["none", "None"], ["symmetrical", "Symmetrical ±"], ["deviation", "Deviation"], ["limits", "Limits"] ].map(([v, l]) => `<option value="${v}" ${tolerance.mode === v ? "selected" : ""}>${l}</option>`).join("")}</select>
        <label>Upper tolerance (DIMTP):</label><input data-d="tp" type="number" step="any" value="${tolerance.upper}" style="width:110px">
        <label>Lower tolerance (DIMTM):</label><input data-d="tm" type="number" step="any" value="${tolerance.lower}" style="width:110px" title="Subtracts this value from the nominal measurement; a negative value adds to it">
        <label>Alternate units (DIMALT):</label><select data-d="alto"><option value="0" ${style.alternate?.enabled ? "" : "selected"}>Off</option><option value="1" ${style.alternate?.enabled ? "selected" : ""}>On — decimal</option></select>
        <label>Alt. multiplier (DIMALTF):</label><input data-d="altf" type="number" min="0.000001" step="any" value="${style.alternate?.factor ?? 1}" style="width:110px" title="Converts the primary reading to the alternate one, e.g. 0.0393700787 for mm to inches">
        <label>Alt. decimals (DIMALTD):</label><input data-d="altd" type="number" min="0" max="${DIM.MAX_DIM_PRECISION}" step="1" value="${style.alternate?.precision ?? 2}" style="width:110px">
        <label>Alt. suffix (DIMAPOST):</label><input data-d="alts" type="text" value="${escapeHtml(style.alternate?.suffix ?? "")}" style="width:110px" placeholder='e.g. " in"'>
        <label>Alt. format (DIMALTU):</label><select data-d="altfmt">${[["decimal", "Decimal"], ["scientific", "Scientific"], ["engineering", "Engineering (feet + decimal inches)"], ["architectural", "Architectural (feet + fraction)"], ["fractional", "Fractional (inches)"]].map(([v, l]) => `<option value="${v}" ${(style.alternate?.format ?? "decimal") === v ? "selected" : ""}>${l}</option>`).join("")}</select>
        <label>Alt. zero suppression (DIMALTZ):</label><select data-d="altz">${[["0", "None"], ["8", "Leading"], ["12", "Trailing"], ["4", "Both"]].map(([v, l]) => `<option value="${v}" ${String(style.alternate?.zeroSuppress ?? 0) === v ? "selected" : ""}>${l}</option>`).join("")}</select>
        <label>Alt. rounding (DIMALTRND):</label><input data-d="altrnd" type="number" min="0" step="any" value="${style.alternate?.rounding ?? 0}" style="width:110px" title="Rounds the alternate value to this multiple; 0 leaves it alone">
      </div>
      <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
        <button data-d="save" style="padding:6px 12px;background:#0284c7;color:#fff;border:none;border-radius:4px;font-weight:600">Save changes to style</button>
        <button data-d="new" style="padding:6px 12px">New from current…</button>
        <button data-d="applyall" style="padding:6px 12px;background:#166534;color:#fff;border:none;border-radius:4px;font-weight:600">Apply style to ALL dims</button>
        <button data-d="applysel" style="padding:6px 12px" ${sel.size ? "" : "disabled title='No selection'"}>Apply to SELECTED dims</button>
        <span style="flex:1"></span>
        <button data-d="close" style="padding:6px 12px">Close</button>
      </div>
      <div style="font-size:11px;color:#7c8593;margin-top:8px">${dimRecords.size} associative dimension(s) in this drawing · DIMLINEAR/DIMALIGNED follow moved geometry automatically.</div>
    `);
    const gD = (k: string) => panel.querySelector<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>(`[data-d=${k}]`)!;
    const readTolerance = (): DIM.DimTolerance | undefined => {
      const mode = gD("tol").value as DIM.DimTolerance["mode"];
      const numberOr = (key: string, previous: number): number => {
        const n = (gD(key) as HTMLInputElement).valueAsNumber;
        return Number.isFinite(n) ? n : previous;
      };
      const upper = numberOr("tp", tolerance.upper);
      const lower = mode === "symmetrical" ? upper : numberOr("tm", tolerance.lower);
      if (!style.tolerance && mode === "none" && upper === 0 && lower === 0) return undefined;
      return { mode: mode === "deviation" && upper === lower ? "symmetrical" : mode, upper, lower };
    };
    const readAlternate = (): DIM.DimAlternate | undefined => {
      const numberOr = (key: string, previous: number): number => {
        const n = (gD(key) as HTMLInputElement).valueAsNumber;
        return Number.isFinite(n) ? n : previous;
      };
      const current = style.alternate;
      const enabled = gD("alto").value === "1";
      const factor = numberOr("altf", current?.factor ?? 1);
      const precision = Math.max(0, Math.min(DIM.MAX_DIM_PRECISION, Math.round(numberOr("altd", current?.precision ?? 2))));
      const suffix = (gD("alts") as HTMLInputElement).value;
      const format = (gD("altfmt").value as DIM.DimLengthFormat) ?? "decimal";
      const zeroSuppress = Math.max(0, Math.round(numberOr("altz", current?.zeroSuppress ?? 0)));
      const rounding = Math.max(0, numberOr("altrnd", current?.rounding ?? 0));
      // An untouched Off row leaves the style exactly as it was.
      if (!current && !enabled && factor === 1 && precision === 2 && !suffix && format === "decimal" && !zeroSuppress && !rounding) return undefined;
      return {
        enabled, factor: factor > 0 ? factor : 1, precision, suffix, format,
        ...(zeroSuppress ? { zeroSuppress } : {}),
        ...(rounding ? { rounding } : {}),
      };
    };
    const readEdits = (): DIM.DimStyle => ({
      ...style,
      textHeight: Math.max(0.1, parseFloat(gD("th").value) || style.textHeight),
      arrowSize: Math.max(0, parseFloat(gD("ar").value) || 0),
      precision: Math.max(0, Math.min(DIM.MAX_DIM_PRECISION, parseInt(gD("pr").value, 10) || 0)),
      suffix: gD("suf").value,
      linearScale: Math.max(1e-4, parseFloat(gD("lf").value) || 1),
      arrowType: (gD("at").value as DIM.DimStyle["arrowType"]) ?? "tick",
      // The second end's form is stored whether or not separate ends is on, the
      // way AutoCAD keeps DIMBLK2: the checkbox only decides what is drawn.
      arrowType2: (gD("at2").value as DIM.DimStyle["arrowType2"]) ?? "tick",
      arrowSeparate: (gD("sah") as HTMLInputElement).checked,
      extOffset: Math.max(0, parseFloat(gD("exo").value) || 0),
      ...(gD("exe").value.trim() ? { extExtend: Math.max(0, parseFloat(gD("exe").value) || 0) } : { extExtend: undefined }),
      ...(gD("gap").value.trim() ? { textGap: Math.max(0, parseFloat(gD("gap").value) || 0) } : { textGap: undefined }),
      tolerance: readTolerance(),
      alternate: readAlternate(),
    });
    const applyStyleTo = (targets: DIM.DimRecord[], label: string, convert: boolean): void => {
      const st = currentDimStyle();
      if (!targets.length) { logCmd("No dimensions to update."); return; }
      // convert=true (Apply buttons) switches the targeted dimensions to the
      // current style (AutoCAD DIMUPDATE semantics); convert=false (Save)
      // only re-renders dimensions that already use the edited style.
      const converted = convert
        ? targets.map((r) => (r.styleName === st.name ? r : { ...r, styleName: st.name }))
        : targets.filter((r) => r.styleName === st.name);
      if (!converted.length) {
        logCmd(convert ? "No dimensions to update." : `No dimensions use style "${st.name}" — nothing to update.`);
        return;
      }
      for (const rec of converted) dimRecords.set(rec.id, rec);
      const batch = DIM.restyleBatch(converted, new Map(dimStyleList.map((s) => [s.name, s])), ents, (r, s) => dimLabelFor(r, s));
      if (!batch.before.length) { logCmd("No dimension entities found to update."); return; }
      commitReplace(batch.before, batch.after);
      const switched = convert ? converted.filter((r, i) => targets[i].styleName !== st.name).length : 0;
      logCmd(`${label}: ${converted.length} dimension(s) re-rendered with style "${st.name}"${switched ? ` (${switched} converted)` : ""}.`);
    };
    gD("close").onclick = closeOverlay;
    gD("save").onclick = () => {
      const edits = readEdits();
      const i = dimStyleList.findIndex((s) => s.name === style.name);
      dimStyleList[i] = edits;
      applyStyleTo([...dimRecords.values()], "DIMSTYLE", false);
      logCmd(`DIMSTYLE: style "${style.name}" saved (ht ${edits.textHeight}, dec ${edits.precision}${edits.suffix ? `, suffix "${edits.suffix}"` : ""}${edits.linearScale !== 1 ? `, factor ${edits.linearScale}` : ""}).`);
      closeOverlay();
    };
    gD("new").onclick = () => {
      void promptLine("New dimension style", "Style name", `${style.name} copy`).then((nm) => {
        const trimmed = (nm ?? "").trim();
        if (!trimmed) return;
        if (dimStyleList.some((s) => s.name.toUpperCase() === trimmed.toUpperCase())) { logCmd(`A style named "${trimmed}" already exists.`); return; }
        dimStyleList.push({ ...readEdits(), name: trimmed });
        currentDimStyleName = trimmed;
        logCmd(`DIMSTYLE: created and switched to "${trimmed}". New DIMLINEAR/DIMALIGNED dimensions use it.`);
        closeOverlay();
        openDimStyleManager();
      });
    };
    gD("applyall").onclick = () => { applyStyleTo([...dimRecords.values()], "DIMSTYLE (all)", true); closeOverlay(); };
    gD("applysel").onclick = () => {
      const ids = new Set<string>();
      for (const i of sel) { const d = ents[i]?.meta?.dimId; if (d) ids.add(d); }
      const targets = [...ids].map((id) => dimRecords.get(id)!).filter(Boolean);
      applyStyleTo(targets, "DIMUPDATE", true);
      closeOverlay();
    };
    // Row click = switch the current style.
    for (const tr of panel.querySelectorAll<HTMLTableRowElement>("tr[data-style]")) {
      tr.onclick = () => {
        currentDimStyleName = tr.dataset.style!;
        logCmd(`DIMSTYLE: current style is now "${currentDimStyleName}".`);
        closeOverlay();
        openDimStyleManager();
      };
    }
  }

  /* ── Plot / PDF Exporter ── */
  // ── A8: viewports + page setups + plot ──
  /** Scale options for the MVIEW / VPORT / plot dialogs (Fit + named scales). */
  function scaleOptions(current: number | "fit"): string {
    const opts = Vp8.PLOT_SCALES.map(
      (s) => `<option value="${s.value}"${(s.value === current || (typeof s.value === "number" && typeof current === "number" && Math.abs(s.value - current) < 1e-12)) ? " selected" : ""}>${s.label}</option>`,
    ).join("");
    if (current !== "fit" && !Vp8.PLOT_SCALES.some((s) => typeof s.value === "number" && Math.abs(s.value - current) < 1e-12)) {
      return `<option value="${current}" selected>${Vp8.plotScaleLabel(current)} (current)</option>` + opts;
    }
    return opts;
  }

  /** MVIEW creation dialog: the two picked corners are the viewport's sheet rect; the scale and lock are set here. */
  function openMviewDialog(rect: Vp8.BBox): void {
    if (!doc || layoutI < 0 || !doc.layouts?.[layoutI]) {
      logCmd("MVIEW: switch to a paper layout first (LAYOUT NEW / layout tab).");
      setTool("select");
      return;
    }
    const panel = openOverlay(`
      <b style="font-size:15px;color:#38bdf8">Create viewport (MVIEW)</b>
      <div style="font-size:12px;color:#9aa4b2;margin-top:4px">Sheet rect ${fmt(rect.maxX - rect.minX)} × ${fmt(rect.maxY - rect.minY)} on "${escapeHtml(doc.layouts[layoutI].name)}" — the model shows through it at the scale below.</div>
      <div style="display:grid;grid-template-columns:auto 1fr;gap:8px 14px;margin-top:12px;align-items:center;font-size:12px">
        <label>Viewport scale:</label>
        <select data-r="mv-scale">${scaleOptions("fit")}</select>
        <label>Locked:</label>
        <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-r="mv-lock"> Lock viewport (zoom / pan inside it is ignored)</label>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px">
        <button data-r="mv-cancel" style="padding:6px 12px">Cancel</button>
        <button data-r="mv-create" style="background:#0284c7;color:white;border:none;padding:6px 16px;border-radius:4px;font-weight:600">Create viewport</button>
      </div>
    `);
    const g = (k: string) => panel.querySelector<HTMLInputElement & HTMLSelectElement>(`[data-r=${k}]`)!;
    g("mv-cancel").onclick = () => { closeOverlay(); setTool("select"); };
    g("mv-create").onclick = () => {
      const raw = g("mv-scale").value;
      const scale: number | "fit" = raw === "fit" ? "fit" : Number(raw);
      const locked = (panel.querySelector<HTMLInputElement>("[data-r=mv-lock]")!).checked;
      const L = doc!.layouts![layoutI];
      const vp = Vp8.createViewport(rect, modelBounds, { scale, locked });
      L.viewports.push(vp);
      closeOverlay();
      setTool("select");
      markDirty();
      draw();
      logCmd(`MVIEW: viewport created on "${L.name}" at ${Vp8.plotScaleLabel(scale)}${locked ? " (locked)" : ""} — double-click it to zoom / pan inside.`);
    };
  }

  /** VPORT dialog: edit the current layout's viewports — scale, lock and rectangular clip. Scale and clip are applied before the lock, because a locked viewport refuses both. */
  function openVportDialog(): void {
    if (!doc || layoutI < 0 || !doc.layouts?.[layoutI]) {
      logCmd("VPORT: switch to a paper layout first (LAYOUT NEW / layout tab).");
      return;
    }
    const L = doc.layouts[layoutI];
    if (!L.viewports.length) {
      logCmd(`VPORT: no viewports on "${L.name}" — use MVIEW to create one.`);
      return;
    }
    const rows = L.viewports.map((vp, i) => {
      const c = vp.clip;
      const num = (v: number | undefined) => (v == null ? "" : String(Math.round(v * 100) / 100));
      return `<tr>
        <td style="padding:4px 8px">#${i + 1}</td>
        <td style="padding:4px 8px"><select data-r="vp-scale-${i}">${scaleOptions(Vp8.viewportScaleOf(vp))}</select></td>
        <td style="padding:4px 8px;text-align:center"><input type="checkbox" data-r="vp-lock-${i}"${vp.locked ? " checked" : ""}></td>
        <td style="padding:4px 8px"><span style="display:flex;gap:4px">
          <input data-r="vp-clip-minx-${i}" value="${num(c?.minX)}" placeholder="minX" style="width:64px">
          <input data-r="vp-clip-miny-${i}" value="${num(c?.minY)}" placeholder="minY" style="width:64px">
          <input data-r="vp-clip-maxx-${i}" value="${num(c?.maxX)}" placeholder="maxX" style="width:64px">
          <input data-r="vp-clip-maxy-${i}" value="${num(c?.maxY)}" placeholder="maxY" style="width:64px">
        </span></td>
        <td style="padding:4px 8px"><input data-r="vp-frozen-${i}" value="${escapeHtml((vp.frozenLayers ?? []).join(", "))}" placeholder="layer names, comma-separated" style="width:180px" title="Layers hidden through this viewport only (VPLAYER / per-viewport freeze)"></td>
      </tr>`;
    }).join("");
    const panel = openOverlay(`
      <b style="font-size:15px;color:#38bdf8">Viewports — "${escapeHtml(L.name)}" (VPORT)</b>
      <div style="font-size:12px;color:#9aa4b2;margin-top:4px">Scale is sheet units per model unit; clip is a rectangle in sheet coordinates (empty = no clip). Frozen layers are hidden through that viewport only — everywhere else they stay visible.</div>
      <table style="margin-top:12px;font-size:12px;border-collapse:collapse">
        <tr style="color:#9aa4b2"><th style="padding:4px 8px;text-align:start">Viewport</th><th style="padding:4px 8px;text-align:start">Scale</th><th style="padding:4px 8px">Locked</th><th style="padding:4px 8px;text-align:start">Clip (sheet rect)</th><th style="padding:4px 8px;text-align:start">Frozen layers</th></tr>
        ${rows}
      </table>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px">
        <button data-r="vp-cancel" style="padding:6px 12px">Cancel</button>
        <button data-r="vp-apply" style="background:#0284c7;color:white;border:none;padding:6px 16px;border-radius:4px;font-weight:600">Apply</button>
      </div>
    `);
    const g = (k: string) => panel.querySelector<HTMLInputElement & HTMLSelectElement>(`[data-r=${k}]`)!;
    g("vp-cancel").onclick = closeOverlay;
    g("vp-apply").onclick = () => {
      const vps = L.viewports.map((vp, i) => {
        let next: DxfViewport = { ...vp, locked: false };
        const raw = g(`vp-scale-${i}`).value;
        const scale: number | "fit" = raw === "fit" ? "fit" : Number(raw);
        next = Vp8.setViewportScale(next, scale, modelBounds);
        const vals = ["minx", "miny", "maxx", "maxy"].map((k) => (g(`vp-clip-${k}-${i}`) as HTMLInputElement).value.trim());
        const nums = vals.map((v) => (v === "" ? null : Number(v)));
        if (nums.every((n) => n === null)) next = Vp8.setViewportClip(next, null);
        else if (nums.every((n) => n !== null && Number.isFinite(n)) && (nums[2] as number) > (nums[0] as number) && (nums[3] as number) > (nums[1] as number)) {
          next = Vp8.setViewportClip(next, { minX: nums[0] as number, minY: nums[1] as number, maxX: nums[2] as number, maxY: nums[3] as number });
        } else {
          logCmd(`VPORT: viewport #${i + 1} clip ignored — enter all four numbers with max > min, or leave all four empty.`);
        }
        // 2D-6: per-viewport freeze — comma-separated layer names. Only
        // names that exist in the layer table are kept; unknown names are
        // ignored with a warning, never invented as layers. Applied before
        // the lock below, because a locked viewport refuses edits (same
        // rule as scale and clip above).
        const frozenRaw = (panel.querySelector<HTMLInputElement>(`[data-r=vp-frozen-${i}]`)!).value.split(",");
        const known = new Set(doc!.layers.map((l) => l.name));
        const unknown = frozenRaw.map((n) => n.trim()).filter((n) => n !== "" && !known.has(n));
        if (unknown.length) logCmd(`VPORT: viewport #${i + 1} frozen layers ignored — no such layer: ${unknown.join(", ")}.`);
        next = Vp8.setViewportFrozenLayers(next, frozenRaw.filter((n) => known.has(n.trim())));
        next.locked = (panel.querySelector<HTMLInputElement>(`[data-r=vp-lock-${i}]`)!).checked;
        return next;
      });
      L.viewports = vps;
      closeOverlay();
      markDirty();
      draw();
      logCmd(`VPORT: ${vps.length} viewport(s) updated on "${L.name}".`);
    };
  }

  /** PAGESETUP dialog: named per-layout page setups (paper, orientation, plot scale, plot area). A layout references one by name; the plot dialog offers it. */
  function openPageSetupDialog(): void {
    if (!doc) { logCmd("PAGESETUP: open a drawing first."); return; }
    if (!doc.pageSetups) doc.pageSetups = {};
    const names = () => Object.keys(doc!.pageSetups ?? {});
    const curLayout = layoutI >= 0 ? doc.layouts?.[layoutI] : undefined;
    let selected = curLayout?.pageSetup && names().includes(curLayout.pageSetup) ? curLayout.pageSetup : names()[0] ?? "";
    const panel = openOverlay(`
      <b style="font-size:15px;color:#38bdf8">Page setups (PAGESETUP)</b>
      <div style="font-size:12px;color:#9aa4b2;margin-top:4px">A named setup stores paper, orientation, plot scale and plot area. Apply one to the current layout and the plot dialog offers it.</div>
      <div style="display:grid;grid-template-columns:auto 1fr;gap:8px 14px;margin-top:12px;align-items:center;font-size:12px">
        <label>Setup:</label>
        <span style="display:flex;gap:6px">
          <select data-r="ps-list" style="flex:1"></select>
          <button data-r="ps-new" style="padding:3px 10px">New…</button>
          <button data-r="ps-delete" style="padding:3px 10px">Delete</button>
        </span>
        <label>Name:</label>
        <input data-r="ps-name" style="padding:4px 6px">
        <label>Paper size:</label>
        <select data-r="ps-paper">${Object.keys(M.PAPER_MM).map((k) => `<option>${k}</option>`).join("")}</select>
        <label>Orientation:</label>
        <select data-r="ps-orient"><option value="landscape">Landscape</option><option value="portrait">Portrait</option></select>
        <label>Plot scale:</label>
        <select data-r="ps-scale">${Vp8.PLOT_SCALES.map((s) => `<option value="${s.value}">${s.label}</option>`).join("")}</select>
        <label>Plot area:</label>
        <select data-r="ps-area">
          <option value="display">Display</option><option value="extents">Extents</option><option value="window">Window</option><option value="layout">Layout</option>
        </select>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px">
        <button data-r="ps-apply-layout" style="padding:6px 12px">Apply to current layout</button>
        <button data-r="ps-cancel" style="padding:6px 12px">Cancel</button>
        <button data-r="ps-save" style="background:#0284c7;color:white;border:none;padding:6px 16px;border-radius:4px;font-weight:600">Save setup</button>
      </div>
    `);
    const g = (k: string) => panel.querySelector<HTMLInputElement & HTMLSelectElement>(`[data-r=${k}]`)!;
    const refreshList = () => {
      const list = g("ps-list") as HTMLSelectElement;
      list.innerHTML = names().map((n) => `<option value="${escapeHtml(n)}"${n === selected ? " selected" : ""}>${escapeHtml(n)}</option>`).join("");
      const s = selected ? doc!.pageSetups![selected] : undefined;
      const cur = s ?? Vp8.defaultPageSetup(selected || "A3-1:50");
      (g("ps-name") as HTMLInputElement).value = cur.name;
      (g("ps-paper") as HTMLSelectElement).value = cur.paper;
      (g("ps-orient") as HTMLSelectElement).value = cur.orient ?? "landscape";
      const sc = g("ps-scale") as HTMLSelectElement;
      const sv = String(cur.scale);
      if (![...sc.options].some((o) => o.value === sv)) {
        const opt = document.createElement("option");
        opt.value = sv; opt.textContent = Vp8.plotScaleLabel(cur.scale); sc.appendChild(opt);
      }
      sc.value = sv;
      (g("ps-area") as HTMLSelectElement).value = cur.area;
    };
    refreshList();
    g("ps-list").onchange = () => { selected = (g("ps-list") as HTMLSelectElement).value; refreshList(); };
    g("ps-new").onclick = () => {
      void promptLine("New page setup", "Setup name (e.g. A3-1:50)", "A3-1:50").then((nm) => {
        const name = (nm ?? "").trim();
        if (!name) return;
        const err = Vp8.validatePageSetupName(name);
        if (err) { logCmd(`PAGESETUP: ${err}`); return; }
        if (names().includes(name)) { logCmd(`PAGESETUP: "${name}" already exists.`); return; }
        doc!.pageSetups![name] = Vp8.defaultPageSetup(name);
        selected = name;
        refreshList();
        markDirty();
      });
    };
    g("ps-delete").onclick = () => {
      if (!selected) return;
      delete doc!.pageSetups![selected];
      if (curLayout && curLayout.pageSetup === selected) curLayout.pageSetup = undefined;
      logCmd(`PAGESETUP: deleted "${selected}".`);
      selected = names()[0] ?? "";
      refreshList();
      markDirty();
    };
    const readFields = (): DxfPageSetup | null => {
      const raw = {
        name: (g("ps-name") as HTMLInputElement).value.trim(),
        paper: (g("ps-paper") as HTMLSelectElement).value,
        orient: (g("ps-orient") as HTMLSelectElement).value,
        scale: (g("ps-scale") as HTMLSelectElement).value === "fit" ? "fit" : Number((g("ps-scale") as HTMLSelectElement).value),
        area: (g("ps-area") as HTMLSelectElement).value,
      };
      const s = Vp8.sanitizePageSetup(raw);
      if (!s) logCmd("PAGESETUP: the setup needs a valid name (at most 64 characters, no <>\"/\\|?*).");
      return s;
    };
    g("ps-save").onclick = () => {
      const s = readFields();
      if (!s) return;
      if (selected && selected !== s.name) delete doc!.pageSetups![selected];
      doc!.pageSetups![s.name] = s;
      selected = s.name;
      closeOverlay();
      markDirty();
      try { captureDrawingSession(); } catch { /* */ }
      logCmd(`PAGESETUP: saved "${s.name}" (${s.paper} ${s.orient ?? "landscape"}, ${Vp8.plotScaleLabel(s.scale)}, ${s.area}).`);
    };
    g("ps-apply-layout").onclick = () => {
      const s = readFields();
      if (!s) return;
      if (!curLayout) { logCmd("PAGESETUP: switch to a paper layout first — page setups apply to layouts."); return; }
      if (!doc!.pageSetups![s.name]) doc!.pageSetups![s.name] = s;
      const idx = doc!.layouts!.indexOf(curLayout);
      doc!.layouts![idx] = Vp8.applyPageSetupToLayout(curLayout, s);
      selected = s.name;
      closeOverlay();
      markDirty();
      draw();
      logCmd(`PAGESETUP: "${s.name}" applied to "${curLayout.name}" (${s.paper}, ${Vp8.plotScaleLabel(s.scale)}, ${s.area}).`);
    };
    g("ps-cancel").onclick = closeOverlay;
  }

  /** The plot dialog's last choices, so a Window pick (which closes the dialog) re-opens it where the user left it. */
  let lastPlotChoices: { layout: number; setupName: string; paper: string; land: boolean; scale: number | "fit"; area: PlotArea } | null = null;

  function openPlot(): void {
    if (blockEdit) { logCmd("PLOT: not available inside BEDIT — close the session with BCLOSE first."); return; }
    if (!doc) return;
    const layouts = doc.layouts ?? [];
    const initLayout = lastPlotChoices?.layout ?? layoutI;
    const initSetupName = lastPlotChoices?.setupName ?? (initLayout >= 0 ? layouts[initLayout]?.pageSetup ?? "" : "");
    const initSetup = initSetupName ? doc.pageSetups?.[initSetupName] : undefined;
    const initPaper = lastPlotChoices?.paper ?? initSetup?.paper ?? (initLayout >= 0 ? layouts[initLayout]?.paper ?? "A3" : "A3");
    const initLand = lastPlotChoices?.land ?? (initSetup ? initSetup.orient !== "portrait" : true);
    const initScale: number | "fit" = lastPlotChoices?.scale ?? initSetup?.scale ?? (initLayout >= 0 ? layouts[initLayout]?.plotScale ?? "fit" : "fit");
    const initArea: PlotArea = lastPlotChoices?.area ?? initSetup?.area ?? (initLayout >= 0 ? layouts[initLayout]?.plotArea ?? "layout" : "display");
    const layoutOpts =
      `<option value="-1"${initLayout < 0 ? " selected" : ""}>Model</option>` +
      layouts.map((l, i) => `<option value="${i}"${i === initLayout ? " selected" : ""}>${escapeHtml(l.name)}</option>`).join("");
    const setupOpts =
      `<option value="">(none — dialog settings)</option>` +
      Object.keys(doc.pageSetups ?? {}).map((n) => `<option value="${escapeHtml(n)}"${n === initSetupName ? " selected" : ""}>${escapeHtml(n)}</option>`).join("");
    const panel = openOverlay(`
      <b style="font-size:15px;color:#38bdf8">drawing workspace Plot — Model / Sheet to PDF</b>
      <div style="display:grid;grid-template-columns:auto 1fr;gap:8px 14px;margin-top:12px;align-items:center;font-size:12px">
        <label>Layout:</label>
        <select data-p="layout">${layoutOpts}</select>
        <label>Page Setup:</label>
        <select data-p="setup">${setupOpts}</select>
        <label>Paper Size:</label>
        <select data-p="paper">${Object.keys(M.PAPER_MM).map((k) => `<option${k === initPaper ? " selected" : ""}>${k}</option>`).join("")}</select>
        <label>Orientation:</label>
        <select data-p="ori"><option value="l"${initLand ? " selected" : ""}>Landscape</option><option value="p"${!initLand ? " selected" : ""}>Portrait</option></select>
        <label>Plot Scale:</label>
        <select data-p="scale">${scaleOptions(initScale)}</select>
        <label>Plot Area:</label>
        <select data-p="area">
          <option value="display"${initArea === "display" ? " selected" : ""}>Display (Screen)</option>
          <option value="extents"${initArea === "extents" ? " selected" : ""}>Extents</option>
          <option value="window"${initArea === "window" ? " selected" : ""}>Window</option>
          <option value="layout"${initArea === "layout" ? " selected" : ""}>Layout</option>
        </select>
        <span data-p="winrow" style="display:${initArea === "window" ? "contents" : "none"}">
          <label>Window:</label>
          <span style="display:flex;gap:6px;align-items:center">
            <button data-p="winpick" style="padding:3px 10px">Pick window…</button>
            <span data-p="winlabel" style="font-size:11px;color:#9aa4b2">${plotWindow ? `${fmt(plotWindow.maxX - plotWindow.minX)} × ${fmt(plotWindow.maxY - plotWindow.minY)} picked` : "not picked yet"}</span>
          </span>
        </span>
        <label>Plot Style:</label>
        <select data-p="mono"><option value="1">Monochrome.ctb (Black &amp; White)</option><option value="0">As Drawn (Color)</option></select>
        <label>Object lineweights:</label>
        <label style="display:flex;gap:6px;align-items:center">
          <input type="checkbox" data-p="objlw"${getLineweightSettings().plotObjectLineweights ? " checked" : ""}>
          <span>Plot object lineweights</span>
        </label>
        <label>Pen Table:</label>
        <span style="display:flex;gap:6px;align-items:center">
          <button data-p="ctbload" style="padding:3px 10px">Load CTB / STB…</button>
          <span data-p="ctbname" style="font-size:11px;color:#9aa4b2">none</span>
        </span>
        <input type="file" data-p="ctbfile" accept=".ctb,.stb" style="display:none">
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px">
        <button data-p="cancel" style="padding:6px 12px">Cancel</button>
        <button data-p="vector" title="Vector PDF of the chosen layout at its own viewport scales, or of Model at the dialog's scale and area" style="padding:6px 12px;background:#065f46;color:white;border:none;border-radius:4px;font-weight:600">Vector PDF</button>
        <button data-p="go" style="background:#0284c7;color:white;border:none;padding:6px 16px;border-radius:4px;font-weight:600">Plot / Print PDF</button>
      </div>
    `);
    const gP = (k: string) => panel.querySelector<HTMLInputElement & HTMLSelectElement>(`[data-p=${k}]`)!;
    gP("cancel").onclick = closeOverlay;
    const applySetupToFields = (setup: DxfPageSetup | undefined) => {
      if (!setup) return;
      (gP("paper") as HTMLSelectElement).value = setup.paper;
      (gP("ori") as HTMLSelectElement).value = setup.orient === "portrait" ? "p" : "l";
      const sc = gP("scale") as HTMLSelectElement;
      const sv = String(setup.scale);
      if (![...sc.options].some((o) => o.value === sv)) {
        const opt = document.createElement("option");
        opt.value = sv; opt.textContent = Vp8.plotScaleLabel(setup.scale); sc.appendChild(opt);
      }
      sc.value = sv;
      (gP("area") as HTMLSelectElement).value = setup.area;
      syncWinRow();
    };
    const syncWinRow = () => {
      const row = panel.querySelector<HTMLElement>("[data-p=winrow]")!;
      row.style.display = (gP("area") as HTMLSelectElement).value === "window" ? "contents" : "none";
    };
    gP("layout").onchange = () => {
      const li = Number((gP("layout") as HTMLSelectElement).value);
      const setupName = li >= 0 ? layouts[li]?.pageSetup ?? "" : "";
      const setup = setupName ? doc!.pageSetups?.[setupName] : undefined;
      (gP("setup") as HTMLSelectElement).value = setup ? setupName : "";
      applySetupToFields(setup);
    };
    gP("setup").onchange = () => {
      const setup = doc!.pageSetups?.[(gP("setup") as HTMLSelectElement).value];
      applySetupToFields(setup);
    };
    gP("area").onchange = syncWinRow;
    const readChoices = () => ({
      layout: Number((gP("layout") as HTMLSelectElement).value),
      setupName: (gP("setup") as HTMLSelectElement).value,
      paper: (gP("paper") as HTMLSelectElement).value,
      land: (gP("ori") as HTMLSelectElement).value === "l",
      scale: ((gP("scale") as HTMLSelectElement).value === "fit" ? "fit" : Number((gP("scale") as HTMLSelectElement).value)) as number | "fit",
      area: (gP("area") as HTMLSelectElement).value as PlotArea,
    });
    gP("winpick").onclick = () => {
      lastPlotChoices = readChoices();
      closeOverlay();
      plotWindowPick = true;
      plotWindowPts = [];
      setTool("select");
      logCmd("PLOT window: specify the first corner (Esc cancels).");
    };
    // Pen table: load a real drawing workspace CTB/STB file and plot through it.
    gP("ctbload").onclick = () => gP("ctbfile").click();
    gP("ctbfile").onchange = async () => {
      const f = gP("ctbfile").files?.[0];
      if (!f) return;
      const res = await loadPlotStyleFile(f);
      if (!res) {
        logCmd(`Could not read plot style table ${f.name} — not a valid CTB/STB file.`);
        return;
      }
      plotStyle = res;
      panel.querySelector("[data-p=ctbname]")!.textContent =
        `${res.fileName} — ${res.table.kind.toUpperCase()}, ${res.table.styles.length} style(s)`;
      logCmd(
        `Pen table loaded: ${res.fileName} (${res.table.kind.toUpperCase()}, ${res.table.styles.length} styles${res.table.description ? `, "${res.table.description}"` : ""}) — plotting will map colours, screening and lineweights through it.`,
      );
      gP("ctbfile").value = "";
    };
    gP("go").onclick = () => {
      const objlw = (gP("objlw") as unknown as HTMLInputElement).checked;
      setLineweightSettings({ plotObjectLineweights: objlw });
      const o = { ...readChoices(), mono: gP("mono").value === "1", objectLineweights: objlw };
      if (o.area === "window" && !plotWindow) {
        logCmd("PLOT: pick a window first (Plot Area = Window, then Pick window…).");
        return;
      }
      lastPlotChoices = { layout: o.layout, setupName: o.setupName, paper: o.paper, land: o.land, scale: o.scale, area: o.area };
      closeOverlay();
      doPlot(o);
    };
    // A20: vector PDF of the chosen layout, through the CAD layout
    // plotter (the same pipeline as the batch plotter). The layout's
    // viewports carry their own scales, so the dialog's plot scale and
    // area do not apply — only its paper and page setup do. 2D-25:
    // Model plots the same way, over a synthetic full-page viewport
    // (modelVectorLayout) at the dialog's scale and area — the area box
    // is the same one the raster path plots (doPlot).
    gP("vector").onclick = () => {
      const o = readChoices();
      const objlw = (gP("objlw") as unknown as HTMLInputElement).checked;
      setLineweightSettings({ plotObjectLineweights: objlw });
      const base = (name || "drawing").replace(/\.(dxf|dwg)$/i, "");
      if (o.layout < 0) {
        if (o.area === "window" && !plotWindow) {
          logCmd("PLOT: pick a window first (Plot Area = Window, then Pick window…).");
          return;
        }
        const box: M.BBox | null =
          o.area === "window" ? plotWindow
          : o.area === "extents" ? (bounds ?? modelBounds)
          : layoutI < 0 ? visibleBox(view) : (bounds ?? modelBounds);
        if (!box) { logCmd("PLOT: nothing to plot — the model is empty."); return; }
        const setup: DxfPageSetup = {
          name: "__model__",
          paper: o.paper,
          orient: o.land ? "landscape" : "portrait",
          scale: o.scale,
          area: o.area as PlotArea,
        };
        const modelLayout = modelVectorLayout(box, o.scale, setup);
        lastPlotChoices = { layout: o.layout, setupName: o.setupName, paper: o.paper, land: o.land, scale: o.scale, area: o.area };
        closeOverlay();
        void downloadCadLayoutPdf(
          { layout: modelLayout, model: modelEnts, blocks: doc!.blocks, setups: { ...(doc!.pageSetups ?? {}), [setup.name]: setup }, layers: doc!.layers, objectLineweights: objlw },
          `${base}-Model.pdf`,
        );
        logCmd(`PLOT: vector PDF of Model (${o.paper} ${setup.orient}) downloading — ${o.area} area at ${Vp8.plotScaleLabel(o.scale)} scale.`);
        return;
      }
      const layout = layouts[o.layout];
      if (!layout) return;
      const setup = o.setupName ? doc!.pageSetups?.[o.setupName] : undefined;
      const plotLayout = setup
        ? Vp8.applyPageSetupToLayout(layout, setup)
        : o.paper !== (layout.paper ?? "A3")
          ? { ...layout, paper: o.paper }
          : layout;
      lastPlotChoices = { layout: o.layout, setupName: o.setupName, paper: o.paper, land: o.land, scale: o.scale, area: o.area };
      closeOverlay();
      void downloadCadLayoutPdf(
        { layout: plotLayout, model: modelEnts, blocks: doc!.blocks, setups: doc!.pageSetups, layers: doc!.layers, objectLineweights: objlw },
        `${base}-${layout.name}.pdf`,
      );
      logCmd(`PLOT: vector PDF of layout "${layout.name}" (${plotLayout.paper ?? "A3"}) downloading — viewport scales as drawn.`);
    };
  }

  /**
   * Plot the CHOSEN layout (or Model) at the chosen scale and area, reusing
   * the same render path the canvas uses — the plot is a raster of what the
   * sheet (or model) shows, printed via the browser. A layout plot renders
   * the sheet with its viewports at the setup's scale; a model plot renders
   * the chosen area box. CTB/STB pen tables keep applying.
   */
  function doPlot(o: { paper: string; land: boolean; area: string; mono: boolean; layout: number; scale: number | "fit"; setupName?: string; objectLineweights?: boolean }): void {
    if (!doc) return;
    const pg = M.paperMm(o.paper, o.land),
      px = M.plotPixels(pg.w, pg.h, 8, 150);
    const setup: DxfPageSetup = {
      name: o.setupName ?? "",
      paper: o.paper,
      orient: o.land ? "landscape" : "portrait",
      scale: o.scale,
      area: o.area as PlotArea,
    };
    const targetLayout = o.layout >= 0 && doc.layouts?.[o.layout] ? o.layout : -1;
    let pv: Vp8.PlotView;
    if (targetLayout >= 0) {
      const sheet = Vp8.setupPaperMm(setup);
      const sheetRect = { minX: 0, minY: 0, maxX: sheet.w, maxY: sheet.h };
      if (o.area === "layout") {
        pv = Vp8.plotViewForLayout(setup, sheetRect);
      } else {
        // Display / Extents / Window re-frame the view inside the sheet.
        const box =
          o.area === "window" && plotWindow ? plotWindow
          : o.area === "extents" ? (M.layoutBounds(doc.layouts![targetLayout]) ?? sheetRect)
          : targetLayout === layoutI ? visibleBox(view) : sheetRect;
        pv = Vp8.plotViewForModel(setup, box);
      }
    } else {
      if (o.area === "window" && !plotWindow) {
        logCmd("PLOT: pick a window first (Plot Area = Window, then Pick window…).");
        return;
      }
      const box =
        o.area === "window" ? plotWindow!
        : o.area === "extents" ? (bounds ?? modelBounds!)
        : layoutI < 0 ? visibleBox(view) : (bounds ?? modelBounds!);
      pv = Vp8.plotViewForModel(setup, box);
    }
    const c = document.createElement("canvas");
    c.width = px.w;
    c.height = px.h;
    const x = c.getContext("2d")!;
    const keep = { bg, cmode, lw, layoutI, ents, idx, bounds, lwtOn };
    bg = "white";
    // The plot dialog's "Plot object lineweights" box: off prints every stroke
    // at the hairline width, as AutoCAD does, and the setting is restored after.
    if (o.objectLineweights === false) lwtOn = false;
    // Loaded CTB/STB pen table maps every entity through its plot styles.
    cmode = o.mono ? "bw" : plotStyle ? "style" : "layer";
    lw = Math.max(lw, px.w / 1200);
    plotting = true;
    try {
      // Render the target space (not necessarily the one on screen).
      if (targetLayout >= 0) {
        layoutI = targetLayout;
        const L = doc.layouts![targetLayout];
        ents = L.entities;
        bounds = M.layoutBounds(L) ?? modelBounds;
        let ix = layoutIdxCache.get(targetLayout);
        if (!ix) {
          ix = M.buildIndex(ents, bounds!);
          layoutIdxCache.set(targetLayout, ix);
        }
        idx = ix;
      } else {
        layoutI = -1;
        ents = modelEnts;
        idx = modelIdx;
        bounds = modelBounds;
      }
      const plotView: M.View = { cx: pv.cx, cy: pv.cy, scale: px.h / pv.viewHeight, w: px.w, h: px.h };
      render(x, plotView, false);
    } finally {
      plotting = false;
      bg = keep.bg;
      cmode = keep.cmode;
      lw = keep.lw;
      lwtOn = keep.lwtOn;
      layoutI = keep.layoutI;
      ents = keep.ents;
      idx = keep.idx;
      bounds = keep.bounds;
    }
    const url = c.toDataURL("image/png");
    const w = window.open("", "_blank");
    if (!w) {
      status("Allow pop-ups to print");
      return;
    }
    const title = targetLayout >= 0 ? doc.layouts![targetLayout].name : "Model";
    w.document.write(
      `<!doctype html><title>${escapeHtml(name || "Plot")} — ${escapeHtml(title)}</title><style>@page{size:${o.paper} ${
        o.land ? "landscape" : "portrait"
      };margin:8mm}html,body{margin:0}img{width:100%;display:block}</style><img src="${url}">`,
    );
    w.document.close();
    w.onload = () => w.print();
    logCmd(`PLOT: ${title} at ${Vp8.plotScaleLabel(o.scale)} on ${o.paper} ${o.land ? "landscape" : "portrait"} (${o.area}).`);
  }

  function base(): string {
    return (name || "drawing").replace(/\.[^.]+$/, "");
  }

  /**
   * Stamp the DXF group 60 Invisible flag onto the entities hidden in this
   * session (HIDEOBJECTS / ISOLATEOBJECTS) without mutating the live records —
   * visibility stays owned by the hiddenEntities set, undo/redo is untouched,
   * and the saved file carries the state through the round trip.
   */
  function stampInvisibleForSave(entities: DxfEntity[]): DxfEntity[] {
    if (!hiddenEntities.size) return entities;
    return entities.map((e) => (hiddenEntities.has(e) && !e.invisible ? { ...e, invisible: true } : e));
  }

  /**
   * DIMENSION entities for the live dimension records (A5): the DXF writer
   * turns each one into a real DIMENSION entity plus its anonymous block,
   * so dimensions survive a save as dimensions instead of dumb LINE/TEXT
   * geometry. Only the four types the reader can measure natively are
   * emitted — angular, arc-length and centre-mark records stay as plain
   * tagged geometry, exactly as before. A record with no drawn entities
   * emits nothing: a bare DIMENSION with no block would re-measure
   * differently from what the user sees.
   */
  function dimensionEntitiesForSave(entities: DxfEntity[]): Extract<DxfEntity, { type: "DIMENSION" }>[] {
    const out: Extract<DxfEntity, { type: "DIMENSION" }>[] = [];
    for (const rec of dimRecords.values()) {
      if (rec.mode !== "linear" && rec.mode !== "aligned" && rec.mode !== "radial" && rec.mode !== "diameter" && rec.mode !== "ordinate") continue;
      const geom = entities.filter((e) => e.meta?.dimId === rec.id);
      if (!geom.length) continue;
      const textEnt = geom.find((e): e is Extract<DxfEntity, { type: "TEXT" }> => e.type === "TEXT");
      const radial = rec.mode === "radial" || rec.mode === "diameter";
      const ordinate = rec.mode === "ordinate";
      out.push({
        type: "DIMENSION",
        layer: rec.layer,
        dimId: rec.id,
        dimType: rec.mode === "linear" ? 0 : rec.mode === "aligned" ? 1 : rec.mode === "diameter" ? 3 : rec.mode === "ordinate" ? 6 : 4,
        styleName: rec.styleName,
        defPoint: radial || ordinate ? { ...rec.p1 } : { ...rec.placement },
        ...(radial ? { curvePoint: { ...rec.p2 } } : ordinate ? { leaderEnd: { ...rec.p2 } } : { extOrigin1: { ...rec.p1 }, extOrigin2: { ...rec.p2 } }),
        ...(textEnt ? { text: textEnt.value, textPoint: { ...textEnt.position } } : {}),
      });
    }
    return out;
  }

  /** DIMSTYLE table for the save: the viewer's live styles over the imported ones. */
  function dimStyleTableForSave(): Record<string, DxfDimStyle> {
    const table: Record<string, DxfDimStyle> = { ...(doc?.dimStyleTable ?? {}) };
    for (const s of dimStyleList) {
      const key = s.name.toUpperCase();
      const saved = table[key];
      const placeholder = saved?.postFix?.indexOf("<>") ?? -1;
      const postFix = placeholder < 0 ? s.suffix : `${saved.postFix!.slice(0, placeholder)}<>${s.suffix}`;
      table[key] = {
        ...(saved?.scale != null ? { scale: saved.scale } : {}),
        textHeight: s.textHeight,
        arrowSize: s.arrowSize,
        decimals: s.precision,
        ...(postFix ? { postFix } : {}),
        ...(s.linearScale !== 1 ? { linearFactor: s.linearScale } : {}),
        ...(s.extOffset != null ? { extOffset: s.extOffset } : {}),
        ...(s.extExtend != null ? { extExtend: s.extExtend } : {}),
        ...(s.textGap != null ? { textGap: s.textGap } : {}),
        // DIMBLK rides on the style: without it every head comes back as a tick.
        // DIMBLK1/DIMBLK2 and DIMSAH ride with it, so a drawing with separate
        // ends reopens with both forms and the setting intact.
        ...(s.arrowType ? { arrowType: s.arrowType } : {}),
        ...(s.arrowType1 ? { arrowType1: s.arrowType1 } : {}),
        ...(s.arrowType2 ? { arrowType2: s.arrowType2 } : {}),
        ...(s.arrowSeparate ? { arrowSeparate: true } : {}),
      };
      if (s.tolerance) writeDxfDimTolerance(table[key], s.tolerance);
      if (s.alternate) writeDxfDimAlternate(table[key], s.alternate);
    }
    return table;
  }

  /**
   * The DXF text for the open drawing: the same source, stamping and dimension
   * expansion QSAVE writes, so the Export DXF button cannot disagree with it.
   */
  function dxfTextForOpenDrawing(): { text: string; entities: number; storedConstraints: number; droppedConstraints: number } | null {
    if (!doc) return null;
    // doc.entities goes stale after erase/undo (the live list is rebound), so
    // serialize from modelEnts — it is kept in sync by add/erase/undo/redo.
    const entities = layoutI < 0 ? ents : modelEnts;
    const stamped = stampInvisibleForSave(entities);
    const savedCons = exportConstraints(relations, entities, (e) => entUid.get(e));
    const text = writeDxf({
      ...doc,
      entities: [...stamped, ...dimensionEntitiesForSave(stamped)],
      dimStyleTable: dimStyleTableForSave(),
      constraints: savedCons.stored,
    });
    return {
      text,
      entities: entities.length,
      storedConstraints: savedCons.stored.length,
      droppedConstraints: savedCons.dropped ?? 0,
    };
  }

  /** Save the edited drawing back to DXF R2010 (QSAVE / SAVE). */
  function saveDxf(): void {
    // A9: saving inside BEDIT would write the session's working copy as
    // the drawing's model entities.
    if (blockEdit) { logCmd("QSAVE: not available inside BEDIT — close the session with BCLOSE first."); return; }
    if (!doc) {
      logCmd("Nothing to save — open a DWG or DXF drawing first.");
      status("Nothing to save");
      return;
    }
    const entities = layoutI < 0 ? ents : modelEnts;
    const fn = `${base()}.dxf`;
    const built = dxfTextForOpenDrawing();
    if (!built) return;
    const text = built.text;
    if (built.storedConstraints) logCmd(`Saved ${built.storedConstraints} constraint(s) with the drawing.`);
    if (built.droppedConstraints) logCmd(`SAVE WARNING: ${built.droppedConstraints} constraint(s) reference erased objects and were not saved.`);
    const blob = new Blob([text], { type: "application/dxf" });
    download(blob, fn);
    // Refresh the welcome-screen drawing history with the freshly saved bytes.
    void recordRecentDrawing({ name: fn, format: "DXF", size: blob.size, blob });
    logCmd(`Saved ${fn} — ${entities.length} entities, ${doc.layers.length} layers.`);
    const lost = layoutsNotSaved(doc);
    const flattened = describeFlattenedCounts(doc.flattened);
    if (flattened) {
      // A multileader is drawn as its lines and its note text, and the drawing
      // holds no multileader entity to write, so the DXF carries the geometry
      // and not the annotation. Say it with the count and the class, the way the
      // skipped-class warning below does (#872).
      logCmd(`SAVE WARNING: ${flattened} were read as geometry and are not written as multileaders in ${fn} — their lines and text are saved in their place.`);
      uiAlert(`${fn} was saved, but ${flattened} were not written as multileaders: this drawing holds them as lines and text, so they cannot be edited as annotations in another program. Keep the original file if you need them.`);
    }
    const unsaved = describeUnsavedSkipped(doc.skipped);
    if (unsaved) {
      logCmd(`SAVE WARNING: ${unsaved} were not imported (unsupported object types) and are NOT in ${fn}. Keep the original file.`);
      uiAlert(`${fn} was saved, but these imported objects are not part of the drawing model and were not written: ${unsaved}. Keep the original file if you need them.`);
    }
    if (lost) uiAlert(`${fn} was saved with the first sheet only. ${lost} other layout${lost === 1 ? "" : "s"} could not be saved to DXF yet.`);
    status(`Saved ${fn}`);
    markSaved();
    setTimeout(() => status(""), 4000);
  }

    /** DWG version used by DWGSAVE; remembered per browser. */
  const DWG_VERSION_KEY = "obs.cad.dwgVersion";
  function currentDwgVersion(): DwgVersionCode {
    try {
      const v = localStorage.getItem(DWG_VERSION_KEY);
      if (v && DWG_VERSIONS.some((x) => x.code === v)) return v as DwgVersionCode;
    } catch { /* storage unavailable */ }
    return DEFAULT_DWG_VERSION;
  }
  async function chooseDwgVersion(): Promise<void> {
    const cur = currentDwgVersion();
    const picked = await pickFromList(
      "DWG version",
      "Write DWG files that open in:",
      DWG_VERSIONS.map((v) => ({ value: v.code, label: v.label })),
      cur,
    );
    if (!picked) { logCmd(`DWG version unchanged: ${dwgVersionLabel(cur)}.`); return; }
    try { localStorage.setItem(DWG_VERSION_KEY, picked); } catch { /* storage unavailable */ }
    const note = DWG_VERSIONS.find((v) => v.code === picked)?.note;
    logCmd(`DWG export now writes ${dwgVersionLabel(picked)}.${note ? " " + note : ""}`);
    status(`DWG version: ${dwgVersionLabel(picked)}`);
  }

/** Export the live edited model as a real binary DWG using the local acadrust WASM writer. */
  async function saveDwg(): Promise<void> {
    if (blockEdit) { logCmd("DWGSAVE: not available inside BEDIT — close the session with BCLOSE first."); return; }
    if (!doc) {
      logCmd("Nothing to export — open or create a drawing first.");
      status("Nothing to export");
      return;
    }
    // Model-space geometry is exported; the first paper-space sheet comes along from doc.layouts.
    const entities = layoutI < 0 ? ents : modelEnts;
    const fn = `${base()}.dwg`;
    if (!entities.length) {
      logCmd("Nothing to export — the model has no drawable entities.");
      status("Nothing to export");
      return;
    }
    // P0-07: loss in a DWG export is a blocking warning, not an advisory
    // note. Two classes are tracked:
    //  - definite loss: skipped imports, INSERT block references (the DWG
    //    writer does not guarantee they survive as live block references),
    //    dimensions whose mode dimensionEntitiesForSave() cannot write as
    //    an associative DIMENSION (angular / arc-length / centre-mark —
    //    only their drawn geometry is exported), and paper-space sheet
    //    names. A lossy DWG must NOT clear the dirty flag: the file on
    //    disk cannot recover the full model, so the drawing stays unsaved
    //    (QSAVE/DXF is the lossless route).
    //  - possible loss: dim styles / text styles that "may" be simplified
    //    — still reported, but they do not block the clean state on their own.
    const skippedEntities = Object.values(doc.skipped ?? {}).reduce((sum, count) => sum + count, 0);
    const layoutCount = doc.layouts?.length ?? 0; // every sheet goes through the DWG converter
    const dimensionStyleCount = Math.max(doc.dimStyles?.length ?? 0, Object.keys(doc.dimStyleTable ?? {}).length);
    const customTextStyles = Object.keys(doc.textStyles ?? {}).filter((name) => !/^standard$/i.test(name));
    const insertCount = entities.filter((e) => e.type === "INSERT").length;
    const dimLossCount = [...dimRecords.values()].filter(
      (r) => !["linear", "aligned", "radial", "diameter", "ordinate"].includes(r.mode),
    ).length;
    const lossWarnings = [
      skippedEntities ? `${skippedEntities} imported entity type(s) were skipped on import and are NOT in the DWG` : "",
      insertCount ? `${insertCount} block reference(s) (INSERT) — the DWG writer does not guarantee they survive as live block references; they may be exploded into plain geometry, so verify them in the target CAD application` : "",
      dimLossCount ? `${dimLossCount} dimension(s) (angular / arc-length / centre-mark) are NOT written as associative DIMENSION entities — only their drawn geometry is exported` : "",
      layoutCount ? `${layoutCount} paper-space sheet(s) written; sheet names are not kept in DWG` : "",
    ].filter(Boolean);
    const lossy = lossWarnings.length > 0;
    const notes = [
      dimensionStyleCount ? `${dimensionStyleCount} dim style(s) may be simplified` : "",
      customTextStyles.length ? `${customTextStyles.length} custom text style(s) may map to Standard` : "",
    ].filter(Boolean);
    if (notes.length) {
      logCmd(`DWG export notes: ${notes.join("; ")}.`);
    }
    if (lossy) {
      logCmd(`DWG export WARNING (lossy): ${lossWarnings.join("; ")}.`);
    }
    try {
      status("Exporting DWG…");
      // Real HATCH entities and the first paper-space sheet go through the converter;
      // tests/cad-dwg-roundtrip.test.cjs reads the DWG back with the real engine.
      const dwgVersion = currentDwgVersion();
      const stamped = stampInvisibleForSave(entities);
      const dxf = writeDxf(
        { ...doc, entities: [...stamped, ...dimensionEntitiesForSave(stamped)], dimStyleTable: dimStyleTableForSave() },
        { version: dwgVersion },
      );
      await validateDxfForDwgExport(dxf, entities.length, doc.layers.map((layer) => layer.name));
      const bytes = await exportDxfToDwg(dxf);
      const blobBuffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(blobBuffer).set(bytes);
      const blob = new Blob([blobBuffer], { type: "application/acad" });
      // Record the exported DWG in the welcome-screen drawing history.
      void recordRecentDrawing({ name: fn, format: "DWG", size: blob.size, blob });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fn;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      logCmd(`Exported ${fn} — ${entities.length} entities, ${doc.layers.length} layers, ${dwgVersionLabel(dwgVersion)} (change with DWGVERSION).`);
      if (lossy) {
        // P0-07: a lossy DWG is not a save of the full model. Warn
        // prominently and keep the drawing dirty — never clear the flag.
        const lossText =
          `DWG export could not preserve everything: ${lossWarnings.join("; ")}. ` +
          `${fn} was exported, but it is NOT a lossless copy of this drawing — the drawing stays unsaved. ` +
          `Use QSAVE (DXF) to keep the full model, and verify ${fn} in the target CAD application before issuing it.`;
        logCmd(`DWG export WARNING (lossy): ${lossWarnings.join("; ")}. The drawing stays dirty — use QSAVE (DXF) for a lossless save.`);
        uiAlert(lossText);
        status(`Exported ${fn} — lossy, drawing still unsaved`);
        markDirty();
      } else {
        status(`Exported ${fn}`);
        markSaved();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Legacy WASM hard-fails on tiny entity-count drift (e.g. 337780 → 337548).
      // Offer DXF so the user still gets a file; new engine tolerates small drift.
      const m = /input has (\d+) entities but DWG re-opened with (\d+)/i.exec(message);
      if (m) {
        const expected = Number(m[1]);
        const actual = Number(m[2]);
        const lost = Math.max(0, expected - actual);
        const pct = expected > 0 ? (lost * 100) / expected : 100;
        const soft = pct <= 3 || lost <= 500;
        logCmd(
          `DWG writer reported ${lost} entit${lost === 1 ? "y" : "ies"} not re-read (${pct.toFixed(3)}%). ` +
            (soft
              ? "Within soft tolerance — saving DXF (full geometry). Rebuild CAD WASM to accept DWG soft-pass natively."
              : "Saving DXF fallback to avoid silent data loss."),
        );
        try {
          const dxfName = `${base()}.dxf`;
          downloadDxf({ ...doc, entities, layouts: undefined }, dxfName);
          // P0-07: DWG was requested but a DXF was saved instead. That
          // must never clear the dirty flag — the drawing is still
          // unsaved as DWG — and the user must be told in plain terms
          // which format actually landed on disk.
          const fallbackText =
            `DWG export failed: ${message}. DWG was requested but ${dxfName} was saved instead — ` +
            `the file on disk is DXF, not DWG. The drawing is still unsaved; re-export DWG after fixing the cause.`;
          logCmd(fallbackText);
          uiAlert(fallbackText);
          status(`DWG export failed — saved ${dxfName} instead`);
          markDirty();
        } catch (e2) {
          const fallbackFailText = `DWG export failed: ${message}. The DXF fallback also failed: ${e2 instanceof Error ? e2.message : String(e2)} — nothing was saved.`;
          logCmd(`DXF fallback failed: ${e2 instanceof Error ? e2.message : String(e2)}`);
          uiAlert(fallbackFailText);
          status("DWG export failed");
          markDirty();
        }
      } else {
        logCmd(`DWG export failed: ${message}`);
        uiAlert(`DWG export failed: ${message} — nothing was saved. The drawing is still unsaved.`);
        status("DWG export failed");
      }
      console.error("[Drawing] DWG export failed:", error);
    }
    window.setTimeout(() => status(""), 5000);
  }

  /* ── Super Copy — cross-drawing clipboard (COPYCLIP / PASTECLIP / PASTEORIG) ──
     Ctrl+C copies the selection together with its layer / linetype / text-style
     definitions and mirrors the payload to localStorage, so the clipboard works
     across drawing tabs, survives a reload and travels between app windows. */

  const CLIP_STORAGE_KEY = "obs.cad.clipboard.v2";

  /** Paste entry points converge here: fall back to the persisted clipboard. */
  function ensureClip(): CadClip | null {
    if (clip && clip.entities.length) return clip;
    try {
      const restored = parseClip(localStorage.getItem(CLIP_STORAGE_KEY));
      if (restored) {
        clip = restored;
        const age = restored.savedAt ? ` (${fmtTime(restored.savedAt)})` : "";
        logCmd(`Clipboard restored${restored.sourceName ? ` from ${restored.sourceName}` : ""}${age} — ${restored.entities.length} object(s).`);
      }
    } catch {
      /* private browsing / storage blocked */
    }
    return clip && clip.entities.length ? clip : null;
  }

  function persistClip(): void {
    if (!clip) return;
    try {
      const json = serializeClip(clip);
      if (json) localStorage.setItem(CLIP_STORAGE_KEY, json);
    } catch {
      /* quota or private browsing — the in-memory clipboard still works */
    }
  }

  function copySelection(): boolean {
    if (!sel.size) {
      logCmd(`COPYCLIP: ${domT("0 found — select objects first.")}`);
      return false;
    }
    const list = [...sel].map((i) => ents[i]).filter(Boolean);
    const b = idx ? M.bboxOfSet(idx, sel) : null;
    const deps = collectClipDeps(list, doc);
    clip = makeClip(
      list,
      b ? { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 } : undefined,
      name || undefined,
      deps,
    );
    if (!clip) return false;
    persistClip();
    const carried = [
      deps.layers?.length ? `${deps.layers.length} layer(s)` : null,
      deps.linetypes ? `${Object.keys(deps.linetypes).length} linetype(s)` : null,
      deps.textStyles ? `${Object.keys(deps.textStyles).length} text style(s)` : null,
    ].filter(Boolean).join(", ");
    logCmd(`COPYCLIP: ${list.length} object(s)${carried ? ` + ${carried}` : ""} — switch file tab and press Ctrl+V (or Ctrl+Shift+V) to paste.`);
    return true;
  }

  /**
   * Super Copy style carry-over: add the clipboard's layer / linetype / text
   * style definitions that are missing from this drawing, so pasted entities
   * keep their source colours, dash patterns and fonts. Existing definitions
   * always win (same rule as the drawing IMPORT merge).
   */
  function applyClipCarryOver(): void {
    if (!doc || !clip) return;
    const miss = missingClipDeps(doc, clip);
    for (const l of miss.layers) doc.layers.push({ ...l });
    if (miss.layers.length) {
      for (const l of miss.layers) if (l.off || l.frozen) hidden.add(l.name);
      buildLayers();
    }
    if (miss.linetypes.length) {
      doc.linetypes = doc.linetypes ?? {};
      for (const [ltName, pat] of miss.linetypes) doc.linetypes[ltName.toUpperCase()] = [...pat];
    }
    if (miss.textStyles.length) {
      doc.textStyles = doc.textStyles ?? {};
      for (const [stName, s] of miss.textStyles) doc.textStyles[stName.toUpperCase()] = { ...s };
    }
    const bits = [
      miss.layers.length ? `${miss.layers.length} layer(s)` : null,
      miss.linetypes.length ? `${miss.linetypes.length} linetype(s)` : null,
      miss.textStyles.length ? `${miss.textStyles.length} text style(s)` : null,
    ].filter(Boolean);
    if (bits.length) logCmd(`PASTECLIP: carried over missing ${bits.join(", ")} from the clipboard.`);
  }

  let pasteN = 0;
  function pasteInstance(atWorld?: M.Pt, toOrigin = false): number {
    if (!doc) {
      logCmd("Nothing to paste — open a drawing first.");
      return 0;
    }
    const c0 = ensureClip();
    if (!c0) {
      logCmd("Clipboard is empty — COPYCLIP objects in any drawing tab first.");
      return 0;
    }
    applyClipCarryOver();
    const c = M.screenToWorld(view, view.w / 2, view.h / 2);
    const span = bounds ? Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) : 0;
    const off = pasteN * Math.max(span * 0.02, 1e-9);
    const at = toOrigin ? undefined : atWorld ?? { x: c.x + off, y: c.y - off };
    const list = clipInstances(c0, at);
    pasteN++;
    if (!list.length) return 0;
    for (const e of list) {
      ents.push(e);
      // Same guard as addDraftEntity: in model space ents IS modelEnts.
      if (layoutI < 0 && modelEnts !== ents) modelEnts.push(e);
    }
    const start = ents.length - list.length;
    pushUndoAct({ type: "add", entities: list });
    redoStack.length = 0;
    markDirty();
    rebuildIndex();
    setSel(list.map((_, i) => start + i));
    logCmd(`PASTE${toOrigin ? "ORIG" : "CLIP"}: ${list.length} object(s)${c0.sourceName ? ` from ${c0.sourceName}` : ""}`);
    draw();
    return list.length;
  }
  const pasteClip = (_at?: M.Pt): number => {
    // Super Copy default: interactive placement — the clipboard ghosts onto the
    // cursor and every click drops a copy (repeatable), like native PASTECLIP.
    ensureClip();
    setTool("paste");
    return 0;
  };
  const pasteOrig = (): number => pasteInstance(undefined, true);

  function download(blob: Blob, fn: string): void {
    const a = document.createElement("a");
    const u = URL.createObjectURL(blob);
    a.href = u;
    a.download = fn;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 4000);
  }

  function exportSvg(): void {
    if (!doc) return;
    const v = view,
      o: string[] = [],
      uid = { n: 0 };
    const F = (n: number) => n.toFixed(2);
    const P = (x: number, y: number) => {
      const q = M.worldToScreen(v, x, y);
      return `${F(q.x)},${F(q.y)}`;
    };

    // Native block references are written as their resolved geometry (SVG has no block model).
    const svgEnts = ents.flatMap((x) => (x.type === "INSERT" ? resolvedDynOf(x) : [x]));
    for (let i = 0; i < svgEnts.length; i++) {
      const e = svgEnts[i];
      if (!shown(e)) continue;
      const col = colorOf(e);
      // Each object exports at its own weight (object, else layer), the same
      // curve the canvas draws with, so an exported drawing does not flatten
      // every line to one width.
      const weightMm = e.lineweight ?? layerOf(e.layer)?.lineweight;
      const strokeW = weightMm != null ? lineweightPx(weightMm) : lw;
      const st = `stroke="${col}" fill="none" stroke-width="${strokeW}"`;
      if (e.type === "LINE") {
        const a = M.worldToScreen(v, e.start.x, e.start.y),
          b = M.worldToScreen(v, e.end.x, e.end.y);
        o.push(`<line x1="${F(a.x)}" y1="${F(a.y)}" x2="${F(b.x)}" y2="${F(b.y)}" ${st}/>`);
      } else if (e.type === "CIRCLE") {
        const c = M.worldToScreen(v, e.center.x, e.center.y);
        o.push(`<circle cx="${F(c.x)}" cy="${F(c.y)}" r="${F(e.radius * v.scale)}" ${st}/>`);
      } else if (e.type === "LWPOLYLINE") {
        o.push(
          `<${e.closed ? "polygon" : "polyline"} points="${e.points.map((q) => P(q.x, q.y)).join(" ")}" ${st}/>`,
        );
      }
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${v.w}" height="${v.h}" viewBox="0 0 ${v.w} ${
      v.h
    }"><rect width="100%" height="100%" fill="${BG[bg] || BG.drafting}"/>${o.join("")}</svg>`;
    download(new Blob([svg], { type: "image/svg+xml" }), `${base()}.svg`);
  }

  function fillMenus(): void {
    /* noop for compatibility */
  }

  /* Quantity takeoff + drawing info — shared by Output › Export and Insert › Data. */
  function doTakeoff(): void {
    if (!doc) return;
    const rows = new Map<string, { type: string; layer: string; count: number; totalLength: number }>();
    for (const e of ents) {
      if (!shown(e)) continue;
      const key = e.type + "|" + e.layer;
      let r = rows.get(key);
      if (!r) {
        r = { type: e.type, layer: e.layer, count: 0, totalLength: 0 };
        rows.set(key, r);
      }
      r.count++;
      const m = M.entityMetrics(e);
      if (m.length != null) r.totalLength += m.length;
    }
    const sorted = [...rows.values()].sort((a, b) => a.type.localeCompare(b.type) || a.layer.localeCompare(b.layer));
    const csv = "type,layer,count,totalLength\n" + sorted.map((r) => r.type + "," + r.layer + "," + r.count + "," + (r.totalLength * scaleCal).toFixed(3)).join("\n");
    download(new Blob([csv], { type: "text/csv" }), base() + "-takeoff.csv");
    logCmd("Takeoff: " + sorted.length + " row(s) exported from " + ents.length + " visible entities");
  }

  function doInfo(): void {
    if (!doc) return;
    // Full drawing status report — everything the reader pulled out of
    // the file's tables and entities, so "what did we read" is answerable in UI.
    const ltNames = Object.keys(doc.linetypes ?? {});
    const styleEntries = Object.entries(doc.textStyles ?? {});
    const dimNames = doc.dimStyles ?? [];
    const fontsInFile = [...new Set(styleEntries.map(([, s]) => s.font).filter((f): f is string => !!f))];
    const fontList = (fs: string[]) => (fs.length ? escapeHtml(fs.slice(0, 14).join(", ")) + (fs.length > 14 ? `, … (+${fs.length - 14})` : "") : "—");
    const styleList = styleEntries.length
      ? styleEntries
          .map(([sn, s]) => `${escapeHtml(sn)} → ${escapeHtml(s.font ?? "default")}${s.height ? ` (h=${s.height})` : ""}${s.bigFont ? ` +${escapeHtml(s.bigFont)}` : ""}`)
          .join("<br>")
      : "—";
    const skippedBits = Object.entries(doc.skipped ?? {})
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `${k} (${n})`);
    const panel = openOverlay(`
        <b style="font-size:15px;color:#38bdf8">Drawing Database Status</b>
        <table style="margin-top:10px;font-size:12px;width:100%">
          <tr><td>File Name:</td><td>${escapeHtml(name)}</td></tr>
          <tr><td>Database Format:</td><td>${escapeHtml((doc.sourceFormat ?? "").toUpperCase())}</td></tr>
          <tr><td>Embedded Preview:</td><td>${previewInfo ? `${previewInfo.format.toUpperCase()} ${previewInfo.width}×${previewInfo.height} — native DWG thumbnail shown while reading` : "none"}</td></tr>
          <tr><td>Drawing Units:</td><td>${escapeHtml(doc.units ?? "unitless")}</td></tr>
          <tr><td>Total Entities:</td><td>${modelEnts.length}</td></tr>
          <tr><td>Total Layers:</td><td>${doc.layers.length}</td></tr>
          <tr><td>Active Layouts:</td><td>${doc.layouts?.length ?? 1}</td></tr>
          <tr><td>Linetype Table:</td><td>${ltNames.length} defined${ltNames.length ? ` — ${escapeHtml(ltNames.slice(0, 12).join(", "))}${ltNames.length > 12 ? ", …" : ""}` : ""}</td></tr>
          <tr><td>LTSCALE:</td><td>${escapeHtml(String(doc.ltscale ?? 1))}</td></tr>
          <tr><td>Text Style Table:</td><td>${styleEntries.length} style(s)</td></tr>
        </table>
        ${styleEntries.length ? `<div style="margin-top:6px;font-size:11px;line-height:1.55;color:#c3cad6;background:#12141c;border:1px solid #1f2633;border-radius:6px;padding:8px 10px">${styleList}</div>` : ""}
        <table style="margin-top:8px;font-size:12px;width:100%">
          <tr><td>Fonts in Drawing:</td><td>${fontList(fontsInFile)}</td></tr>
          <tr><td>Dimension Style Table:</td><td>${dimNames.length} style(s)${dimNames.length ? ` — ${escapeHtml(dimNames.slice(0, 12).join(", "))}${dimNames.length > 12 ? ", …" : ""}` : ""}</td></tr>
          <tr><td>Entities Not Drawn:</td><td>${skippedBits.length ? escapeHtml(skippedBits.join(", ")) : "none"}</td></tr>
        </table>
        <div style="margin-top:14px"><button data-r="inf-close" style="padding:6px 14px">Close</button></div>
      `);
    panel.querySelector("[data-r=inf-close]")?.addEventListener("click", closeOverlay);
  }

  /* ── Drawing maintenance: PURGE / AUDIT / OVERKILL ── */

  /** PURGE: delete layers that carry no entities and are not current. */
  function purgeDrawing(): void {
    // A9: PURGE during BEDIT would see the edited block as unused (its
    // references live in the stashed model) and delete its definition.
    if (blockEdit) { logCmd("PURGE: not available inside BEDIT — close the session with BCLOSE first."); return; }
    if (!doc) return;
    const used = new Set<string>(["0", currentLayer]);
    for (const e of modelEnts) used.add(e.layer);
    for (const L of doc.layouts ?? []) for (const e of L.entities) used.add(e.layer);
    const removed: string[] = [];
    doc.layers = doc.layers.filter((l) => {
      if (used.has(l.name)) return true;
      removed.push(l.name);
      return false;
    });
    for (const nm of removed) hidden.delete(nm);
    buildLayers();
    markDirty();
    logCmd(removed.length ? `PURGE: ${removed.length} unused layer(s) removed — ${removed.join(", ")}.` : "PURGE: no unreferenced layers found.");
  }

  /** AUDIT / OVERKILL: repair layer refs, drop zero-length and duplicate entities. */
  function auditDrawing(overkillOnly = false): void {
    if (!doc) return;
    const layerNames = new Set(doc.layers.map((l) => l.name));
    const before: DxfEntity[] = [...ents];
    const repaired: DxfEntity[] = [];
    const seen = new Set<string>();
    let fixedLayer = 0,
      zeroLen = 0,
      dupes = 0;
    const sig = (e: DxfEntity): string => {
      const f = (v: number): string => v.toFixed(6);
      switch (e.type) {
        case "INSERT":
          return `I|${e.layer}|${e.name}|${f(e.position.x)},${f(e.position.y)}|${f(e.scale?.x ?? 1)},${f(e.scale?.y ?? 1)}|${f(e.rotation ?? 0)}`;
        case "LINE":
          return `L|${e.layer}|${f(e.start.x)},${f(e.start.y)}|${f(e.end.x)},${f(e.end.y)}`;
        case "CIRCLE":
          return `C|${e.layer}|${f(e.center.x)},${f(e.center.y)}|${f(e.radius)}`;
        case "ARC":
          return `A|${e.layer}|${f(e.center.x)},${f(e.center.y)}|${f(e.radius)}|${f(e.startAngle)}|${f(e.endAngle)}`;
        case "LWPOLYLINE":
          return `P|${e.layer}|${e.closed ? 1 : 0}|${e.points.map((q) => `${f(q.x)},${f(q.y)}`).join(";")}`;
        case "TEXT":
          return `T|${e.layer}|${f(e.position.x)},${f(e.position.y)}|${e.value}`;
        case "POINT":
          return `D|${e.layer}|${f(e.position.x)},${f(e.position.y)}`;
        case "RAY":
          return `R|${e.layer}|${f(e.start.x)},${f(e.start.y)}|${f(e.direction.x)},${f(e.direction.y)}`;
        case "XLINE":
          return `X|${e.layer}|${f(e.start.x)},${f(e.start.y)}|${f(e.direction.x)},${f(e.direction.y)}`;
        case "DIMENSION":
          return `D|${e.layer}|${e.dimType}|${f(e.defPoint.x)},${f(e.defPoint.y)}|${e.extOrigin1 ? `${f(e.extOrigin1.x)},${f(e.extOrigin1.y)}` : ""}|${e.extOrigin2 ? `${f(e.extOrigin2.x)},${f(e.extOrigin2.y)}` : ""}|${e.curvePoint ? `${f(e.curvePoint.x)},${f(e.curvePoint.y)}` : ""}|${e.text ?? ""}`;
        case "TABLE":
          return `B|${e.layer}|${f(e.position.x)},${f(e.position.y)}|${f(e.rotation ?? 0)}|${e.colWidths.map(f).join(",")}|${e.rowHeights.map(f).join(",")}|${JSON.stringify(e.cells)}`;
        case "IMAGE":
          return `M|${e.layer}|${f(e.position.x)},${f(e.position.y)}|${f(e.u.x)},${f(e.u.y)}|${f(e.v.x)},${f(e.v.y)}|${e.pixelSize.w}x${e.pixelSize.h}|${e.file ?? ""}`;
      }
    };
    for (const e of before) {
      let cur = e;
      if (!layerNames.has(cur.layer)) {
        cur = { ...cur, layer: "0" };
        fixedLayer++;
      }
      const dead =
        (cur.type === "LINE" && Math.hypot(cur.end.x - cur.start.x, cur.end.y - cur.start.y) < 1e-9) ||
        (cur.type === "CIRCLE" && cur.radius < 1e-9) ||
        (cur.type === "LWPOLYLINE" && cur.points.length < 2) ||
        (cur.type === "TEXT" && !cur.value.trim());
      if (dead) {
        zeroLen++;
        continue;
      }
      const s = sig(cur);
      if (seen.has(s)) {
        dupes++;
        continue;
      }
      seen.add(s);
      repaired.push(cur);
    }
    if (fixedLayer || zeroLen || dupes) {
      commitReplace(before, repaired);
      logCmd(
        `AUDIT: ${fixedLayer} layer reference(s) repaired, ${zeroLen} degenerate object(s) removed, ${dupes} duplicate(s) removed.`,
      );
    } else logCmd(overkillOnly ? "OVERKILL: no duplicate objects found." : "AUDIT: no errors found in the drawing database.");
  }

  /* ── Named views (VIEW S / VIEW R) ── */
  function saveNamedView(): void {
    void promptLine("Save View", "View name", `View${namedViews.size + 1}`).then((nm) => {
      const k = (nm ?? "").trim();
      if (!k) return;
      namedViews.set(k, { ...view });
      logCmd(`VIEW: saved "${k}".`);
    });
  }

  function restoreNamedView(): void {
    const names = [...namedViews.keys()];
    if (!names.length) {
      logCmd("VIEW: no saved views (VIEW S <name>).");
      return;
    }
    void promptLine("Restore View", `Name — ${names.join(", ")}`, names[0]).then((nm) => {
      const k = (nm ?? "").trim();
      const v = namedViews.get(k);
      if (!v) {
        logCmd(`VIEW: "${k}" not found.`);
        return;
      }
      pushView();
      view = { ...v, w: view.w, h: view.h };
      draw();
      logCmd(`VIEW: restored "${k}".`);
    });
  }

  function viewCommand(rest: string[]): void {
    const sub = (rest[0] ?? "").toUpperCase();
    const k = rest.slice(1).join(" ").trim();
    // A name the file itself defines ("VIEW <name>") restores the drawing's own
    // named view; VIEW S / VIEW R keep their existing meaning for saved views.
    if (k && !["S", "SAVE", "R", "RESTORE"].includes(sub)) {
      const fileView = fileNamedViews().find((v) => v.name.toUpperCase() === `${sub} ${k}`.trim().toUpperCase());
      if (fileView) { restoreFileNamedView(fileView); return; }
    }
    if (!k && sub && !["S", "SAVE", "R", "RESTORE"].includes(sub)) {
      const fileView = fileNamedViews().find((v) => v.name.toUpperCase() === sub);
      if (fileView) { restoreFileNamedView(fileView); return; }
    }
    if (sub === "S" || sub === "SAVE") {
      if (k) {
        namedViews.set(k, { ...view });
        logCmd(`VIEW: saved "${k}".`);
      } else saveNamedView();
      return;
    }
    if (sub === "R" || sub === "RESTORE") {
      if (k) {
        const v = namedViews.get(k);
        if (!v) {
          logCmd(`VIEW: "${k}" not found.`);
          return;
        }
        pushView();
        view = { ...v, w: view.w, h: view.h };
        draw();
        logCmd(`VIEW: restored "${k}".`);
      } else restoreNamedView();
      return;
    }
    const names = [...namedViews.keys()];
    const fileNames = fileNamedViews().map((v) => v.name);
    const parts: string[] = [];
    if (names.length) parts.push(`saved views — ${names.join(", ")}`);
    if (fileNames.length) parts.push(`named views in the drawing — ${fileNames.join(", ")} (VIEW <name> restores one)`);
    logCmd(parts.length ? `VIEW: ${parts.join("; ")}` : "VIEW: no saved views (VIEW S <name>) and this drawing stores none.");
  }

  /* ── Layer states (LAYERSTATE S / R, A16) ──
   * A state captures the FULL property set of every layer (off, frozen,
   * locked, colour, linetype, lineweight, transparency, plot) plus the
   * current layer — not just off/frozen as before — and is persisted
   * with the drawing through the per-drawing session store. */
  function applyLayerStateSnapshot(snap: LayerMgr.LayerStateSnapshot): void {
    if (!doc) return;
    const r = LayerMgr.applyLayerState(doc, snap);
    hidden.clear();
    for (const n of [...r.off, ...r.frozen]) hidden.add(n);
    for (const l of doc.layers) {
      if (r.off.includes(l.name) || r.frozen.includes(l.name)) hidden.add(l.name);
      else if (!l.off && !l.frozen) hidden.delete(l.name);
    }
    if (r.current) currentLayer = r.current;
    buildLayers();
    draw();
    if (r.missing.length) logCmd(`LAYERSTATE: restored "${snap.name}" (${r.applied.length} layers; ${r.missing.length} missing in this drawing: ${r.missing.join(", ")}).`);
    else logCmd(`LAYERSTATE: restored "${snap.name}" (${r.applied.length} layers).`);
  }

  function saveLayerState(): void {
    void promptLine("Layer State", "State name", `State${layerStates.size + 1}`).then((nm) => {
      const k = (nm ?? "").trim();
      if (!k || !doc) return;
      const snap = LayerMgr.captureLayerState(doc, currentLayer);
      snap.name = k;
      layerStates.set(k, snap);
      logCmd(`LAYERSTATE: saved "${k}" (${doc.layers.length} layers, current "${currentLayer}").`);
      scheduleSessionSave();
    });
  }

  function restoreLayerState(): void {
    const names = [...layerStates.keys()];
    if (!names.length) {
      logCmd("LAYERSTATE: no saved states (LAYERSTATE S <name>).");
      return;
    }
    void promptLine("Restore Layer State", `Name — ${names.join(", ")}`, names[0]).then((nm) => {
      const k = (nm ?? "").trim();
      const st = layerStates.get(k);
      if (!st) {
        logCmd(`LAYERSTATE: "${k}" not found.`);
        return;
      }
      applyLayerStateSnapshot(st);
      scheduleSessionSave();
    });
  }

  function layerStateCommand(rest: string[]): void {
    const sub = (rest[0] ?? "").toUpperCase();
    const k = rest.slice(1).join(" ").trim();
    if (sub === "S" || sub === "SAVE") {
      if (k && doc) {
        const snap = LayerMgr.captureLayerState(doc, currentLayer);
        snap.name = k;
        layerStates.set(k, snap);
        logCmd(`LAYERSTATE: saved "${k}" (${doc.layers.length} layers, current "${currentLayer}").`);
        scheduleSessionSave();
      } else saveLayerState();
      return;
    }
    if (sub === "R" || sub === "RESTORE") {
      if (k && doc) {
        const st = layerStates.get(k);
        if (!st) {
          logCmd(`LAYERSTATE: "${k}" not found.`);
          return;
        }
        applyLayerStateSnapshot(st);
        scheduleSessionSave();
      } else restoreLayerState();
      return;
    }
    const names = [...layerStates.keys()];
    logCmd(names.length ? `LAYERSTATE: saved states — ${names.join(", ")}` : "LAYERSTATE: no saved states (LAYERSTATE S <name>).");
  }

  /* ── FIND / REPLACE text ── */
  async function findReplace(): Promise<void> {
    const q = await promptLine("Find and Replace", "Text to find", "");
    if (!q) return;
    const rep = await promptLine("Replace With", "Replacement text (empty removes it)", "");
    const before: DxfEntity[] = [];
    const after: DxfEntity[] = [];
    for (const e of ents) {
      if (e.type !== "TEXT" || !e.value.includes(q)) continue;
      before.push(e);
      after.push({ ...e, value: e.value.split(q).join(rep ?? "") });
    }
    if (!before.length) {
      logCmd(`FIND: "${q}" not found in the drawing.`);
      return;
    }
    commitReplace(before, after);
    logCmd(`FIND: ${before.length} text object(s) updated.`);
  }

  /* ── Rectangular ARRAY ── */
  function arrayRect(): void {
    if (!sel.size) {
      logCmd("ARRAY: select objects first.");
      return;
    }
    void promptLine("Rectangular Array", "rows columns rowSpacing colSpacing [gridAngleDeg] (maximum 10,000 new objects)", "2 2 100 100 0").then((s) => {
      const m = (s ?? "").trim().split(/\s+/).map(Number);
      if ((m.length !== 4 && m.length !== 5) || m.some((x) => !Number.isFinite(x))) {
        logCmd("ARRAY: enter rows columns rowSpacing colSpacing and optional grid angle.");
        return;
      }
      const [rows, cols, rs, cs, angle = 0] = m;
      const before = [...sel].map((i) => ents[i]).filter((e): e is DxfEntity => !!e);
      try {
        const copies = X.rectArrayEnts(before, rows, cols, rs, cs, angle);
        if (!copies.length) { logCmd("ARRAY: choose more than one row/column position."); return; }
        addEntities(copies);
        logCmd(`ARRAY: ${copies.length} copies added (${rows} rows × ${cols} columns, grid rotated ${angle.toFixed(2)}°).`);
      } catch (err) {
        logCmd(`ARRAY: ${(err as Error).message}`);
      }
    });
  }

  async function arrayPolar(): Promise<void> {
    if (!sel.size) {
      logCmd("ARRAYPOLAR: select objects first.");
      return;
    }
    const before = [...sel].map((i) => ents[i]).filter((e): e is DxfEntity => !!e);
    if (!before.length) return;
    const box = idx ? M.bboxOfSet(idx, sel) : null;
    const defaultCenter = box ? { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 } : { x: 0, y: 0 };
    const centerText = await promptLine("Polar Array — Centre", "Enter centre X,Y in drawing coordinates (the selected extents centre is the default)", `${defaultCenter.x.toPrecision(8)}, ${defaultCenter.y.toPrecision(8)}`);
    if (centerText == null) return;
    const centerParts = centerText.trim().split(/[,;\s]+/).filter(Boolean).map(Number);
    if (centerParts.length !== 2 || centerParts.some((n) => !Number.isFinite(n))) {
      logCmd("ARRAYPOLAR: centre must be two finite coordinates, for example 0,0.");
      return;
    }
    const countText = await promptLine("Polar Array — Items", "Total positions including the original (2–360)", "6");
    if (countText == null) return;
    const count = Number(countText);
    if (!Number.isInteger(count) || count < 2 || count > 360) {
      logCmd("ARRAYPOLAR: item count must be an integer from 2 to 360.");
      return;
    }
    const angleText = await promptLine("Polar Array — Fill Angle", "Sweep in degrees; 360 makes a full circle, negative values run clockwise", "360");
    if (angleText == null) return;
    const angle = Number(angleText);
    if (!Number.isFinite(angle) || Math.abs(angle) < 1e-9 || Math.abs(angle) > 360) {
      logCmd("ARRAYPOLAR: sweep must be non-zero and no greater than 360 degrees.");
      return;
    }
    const rotateText = await promptLine("Polar Array — Rotate Items", "Rotate each copy with the array? (Yes/No)", "Yes");
    if (rotateText == null) return;
    if (!/^(y|yes|n|no|true|false|1|0)$/i.test(rotateText.trim())) {
      logCmd("ARRAYPOLAR: answer Yes or No for Rotate Items.");
      return;
    }
    const rotateItems = /^(y|yes|true|1)$/i.test(rotateText.trim());
    try {
      const copies = X.polarArrayEnts(before, { x: centerParts[0], y: centerParts[1] }, count, angle, rotateItems);
      addEntities(copies);
      logCmd(`ARRAYPOLAR: ${copies.length} copies added around (${fmt(centerParts[0])}, ${fmt(centerParts[1])}), ${count} positions over ${angle}°.`);
    } catch (err) {
      logCmd(`ARRAYPOLAR: ${(err as Error).message}`);
    }
  }

  /* ── Insert tab: blocks, file-as-block, SVG import, fields ── */
  function ensureDocLayers(defs: Array<{ name: string; color: number }>): void {
    if (!doc) return;
    const have = new Set(doc.layers.map((l) => l.name));
    let added = 0;
    for (const l of defs) if (!have.has(l.name)) { doc.layers.push({ ...(l as any) }); added++; }
    if (added) { for (const l of doc.layers) if ((l as any).off || (l as any).frozen) hidden.add(l.name); buildLayers(); }
  }

  /** Ghost-place `entities` at the cursor; each click drops one copy, Enter / Esc ends. */
  function beginPlacement(entities: DxfEntity[], base: { x: number; y: number }, label: string): void {
    pendingPlacement = { entities, base, label };
    setTool("paste");
    draw();
  }

  function blockBaseChoices(b: M.BBox | null): Array<[string, string]> {
    return [
      ["ll", "Lower-left of the selection"],
      ["center", "Centre of the selection"],
      ["origin", "Drawing origin (0,0)"],
    ];
  }
  function resolveBlockBase(choice: string, b: M.BBox | null): { x: number; y: number } {
    if (choice === "origin" || !b) return { x: 0, y: 0 };
    return choice === "center" ? { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 } : { x: b.minX, y: b.minY };
  }

  async function createBlockCmd(args: string[]): Promise<void> {
    if (!doc) { logCmd("BLOCK: open or start a drawing first."); return; }
    if (!sel.size) { logCmd(`BLOCK: ${domT("0 found — select the objects first, then run BLOCK.")}`); return; }
    const list = [...sel].map((i) => ents[i]).filter(Boolean);
    const b = idx ? M.bboxOfSet(idx, sel) : null;
    const r = await openFormModal({
      title: "Create Block",
      subtitle: `${list.length} object(s) selected`,
      fields: [
        { kind: "text", key: "name", label: "Name", default: args[0] ?? `Block${blockLib.size + 1}`, validate: (v) => validateBlockName(String(v)) },
        { kind: "select", key: "base", label: "Base point", options: blockBaseChoices(b), default: "ll", hint: "The point that lands on your click when the block is inserted." },
        { kind: "text", key: "desc", label: "Description", default: "" },
        { kind: "checkbox", key: "remove", label: "Replace the selected objects by a reference to the block", default: true },
      ],
      submitLabel: "Create",
    });
    if (!r) { logCmd("BLOCK cancelled."); return; }
    const nm = String(r.name).trim();
    const exists = blockLib.has(nm) || !!doc.blocks?.[nm];
    if (exists && !(await confirmDialog("Redefine block", `A block named "${nm}" already exists. Replace its definition? Every reference to it updates.`))) { logCmd("BLOCK cancelled."); return; }
    try {
      const baseP = resolveBlockBase(String(r.base), b);
      const def = makeBlock(nm, list, baseP, doc.layers as any, String(r.desc || "") || undefined);
      blockLib.add(def, true);
      // Native definition in the drawing's own block table (one transaction with the entity change).
      const bBefore = snapBlocks();
      BE.createBlock(doc, nm, list, { base: baseP, description: String(r.desc || "") || undefined, overwrite: true, attdefs: pendingAttdefs.map((a) => ({ ...a, position: { ...a.position } })) });
      if (pendingAttdefs.length) { logCmd(`BLOCK: ${pendingAttdefs.length} attribute definition(s) stored in "${nm}" — INSERT will ask for their values.`); pendingAttdefs = []; }
      const bAfter = snapBlocks();
      if (r.remove) {
        const ref = BE.makeInsert(doc, nm, baseP, { layer: currentLayer });
        commitReplace(list, [ref], { before: bBefore, after: bAfter });
      } else {
        pushUndoAct({ type: "add", entities: [], blocksBefore: bBefore, blocksAfter: bAfter });
        markDirty();
      }
      const stored = persistBlockLib();
      logCmd(`BLOCK: "${def.name}" defined from ${list.length} object(s).${stored ? "" : " (Could not store it in this browser; it lasts until you close the page.)"}`);
    } catch (err) { logCmd(`BLOCK failed: ${(err as Error).message}`); }
  }

  async function blockFromFile(f: File): Promise<string | null> {
    try {
      const r = await readCadFile(f);
      const incoming = r.doc.entities.filter((e) => { const bb = M.entityBBox(e); return Number.isFinite(bb.minX + bb.maxX + bb.minY + bb.maxY); });
      if (!incoming.length) throw new Error("the file has no drawable geometry");
      let nm = f.name.replace(/\.[^.]+$/, "").replace(/[<>/\\":;?*|,=`]/g, "_").trim() || "Imported";
      if (nm.startsWith("*")) nm = "_" + nm.slice(1);
      if (blockLib.has(nm) && !(await confirmDialog("Redefine block", `A block named "${nm}" already exists. Replace it with the contents of ${f.name}?`))) return null;
      blockLib.add(makeBlock(nm, incoming, { x: 0, y: 0 }, r.doc.layers as any, `From ${f.name}`), true);
      persistBlockLib();
      logCmd(`INSERT: ${f.name} read as block "${nm}" (${incoming.length} objects, base point 0,0).`);
      return nm;
    } catch (err) {
      logCmd(`INSERT failed: ${(err as Error).message}`);
      return null;
    }
  }

  /* ── BEDIT: in-place block editor (A9) ── */
  /**
   * Open a BEDIT session on a block definition. The definition's entities
   * (cloned, in block space) replace the live entity list; the model and
   * layout lists are stashed untouched. Unlike REFEDIT this does NOT
   * explode into the model and does NOT rebuild the library copy with the
   * base forced to 0,0 — closing saves the edited entities back into the
   * native `doc.blocks` definition with its original base point, so every
   * INSERT reference updates at once (lazy resolution + touchBlocks).
   */
  function openBlockEdit(nameArg?: string): void {
    if (blockEdit) { logCmd(`BEDIT: already editing "${blockEdit.session.name}" — close it with BCLOSE first.`); return; }
    if (!doc) { logCmd("BEDIT: open a drawing first."); return; }
    let nm = (nameArg ?? "").trim();
    if (!nm) {
      const ins = [...sel].map((i) => ents[i]).find((e): e is DxfInsert => !!e && e.type === "INSERT");
      if (ins) nm = ins.name;
    }
    if (!nm) {
      const names = [...new Set([...Object.keys(doc.blocks ?? {}).filter((n) => !n.startsWith("*")), ...blockLib.names()])];
      logCmd(names.length ? `BEDIT: BEDIT <blockname>. Blocks: ${names.slice(0, 20).join(", ")}` : "BEDIT: no blocks defined yet. Create one with BLOCK first.");
      return;
    }
    let def = findBlock(doc.blocks, nm);
    if (!def) {
      const lib = blockLib.get(nm);
      if (!lib) { logCmd(`BEDIT: block "${nm}" not found.`); return; }
      try { def = BE.createBlock(doc, nm, lib.entities, { base: lib.base }); }
      catch (e) { logCmd(`BEDIT: ${(e as Error).message}`); return; }
    }
    let session: BlockEdit9.BlockEditSession;
    try { session = BlockEdit9.openBlockEditSession(def); }
    catch (e) { logCmd(`BEDIT: ${(e as Error).message}`); return; }
    clearModState();
    blockEdit = {
      session,
      savedEnts: ents,
      savedModelEnts: modelEnts,
      savedLayoutI: layoutI,
      savedBounds: bounds,
      savedModelBounds: modelBounds,
      savedUndoDepth: undoStack.length,
      dimIdsAtOpen: new Set(dimRecords.keys()),
    };
    ents = session.entities;
    layoutI = -1;
    sel.clear();
    selected = -1;
    pts = [];
    drawn = [];
    activeViewport = null;
    setTool("select");
    const b = session.entities.reduce<M.BBox | null>((acc, e) => (acc ? M.unionBBox(acc, M.entityBBox(e)) : M.entityBBox(e)), null);
    if (b) { bounds = b; view = M.fitView(b, view.w, view.h, 0.06); }
    rebuildIndex();
    buildLayers();
    showProps();
    beditTextEl.textContent = `Editing block "${session.name}" — base ${session.base.x}, ${session.base.y} — the model is hidden until you close.`;
    beditEl.style.display = "flex";
    updateStatus();
    // A9: the session shows the current visibility state's objects.
    applyDynVisibilityToSession();
    draw();
    logCmd(`BEDIT: editing "${session.name}" — ${session.entities.length} object(s) in block space. BCLOSE saves (all references update), BCLOSE DISCARD abandons.`);
  }

  /**
   * Close the BEDIT session. Saving redefines the native `doc.blocks`
   * definition with the session's edited entities and the original base
   * point (touchBlocks invalidates every reference's cached resolution);
   * discarding restores the stashed drawing exactly. Either way the
   * session's undo acts are dropped, so the outer drawing's undo history
   * is what it was when the session opened (2D-21: undo/redo work inside
   * a session, on the session's acts only). 2D-22: dimensions authored
   * inside a session become real DIMENSION entities in the block
   * definition (their live records are dropped — the geometry now lives
   * in the block, so a record pointing at block-space coordinates would
   * be stale); angular / arc-length / centre-mark dimensions have no
   * DIMENSION entity in this model, so theirs stay plain geometry, with
   * the record dropped all the same.
   */
  function closeBlockEdit(discard: boolean): void {
    if (!blockEdit) { logCmd("BCLOSE: no BEDIT session active."); return; }
    const be = blockEdit;
    blockEdit = null;
    // A9: session visibility hiding must not leak into the restored drawing.
    for (const e of dynHiddenSession) hiddenEntities.delete(e);
    dynHiddenSession.clear();
    // 2D-22: any dimension record not present when the session opened was
    // authored inside it — its geometry lives in the session list, not the
    // model, so its record must not survive the close: on save the
    // convertible ones become real DIMENSION entities in the block
    // definition (built by the same dimensionEntitiesForSave the QSAVE
    // path uses) and the rest keep their geometry as plain lines/text;
    // on discard the records go with the geometry. The DIMCONTINUE /
    // DIMBASELINE chain roots are cleared too when they point at a
    // session record.
    const sessionDimIds = [...dimRecords.keys()].filter((id) => !be.dimIdsAtOpen.has(id));
    const dropSessionDims = (): void => {
      for (const id of sessionDimIds) { dimRecords.delete(id); dimOverrides.delete(id); }
      if (lastLinearRecord && sessionDimIds.includes(lastLinearRecord.id)) lastLinearRecord = null;
      if (lastBaselineRecord && sessionDimIds.includes(lastBaselineRecord.id)) lastBaselineRecord = null;
    };
    if (!discard) {
      if (sessionDimIds.length) {
        const converted = dimensionEntitiesForSave(ents);
        if (converted.length) {
          const ids = new Set(converted.map((d) => d.dimId));
          ents = ents.filter((e) => !(e.meta?.dimId && ids.has(e.meta.dimId)));
          ents.push(...converted);
        }
        dropSessionDims();
      }
      let def: DxfBlockDef;
      try { def = BlockEdit9.closeBlockEditSession(be.session, ents); }
      catch (e) { blockEdit = be; applyDynVisibilityToSession(); logCmd(`BCLOSE: ${(e as Error).message}`); return; }
      if (doc) {
        const count = BlockEdit9.countBlockInstances(def.name, be.savedModelEnts, ...(doc.layouts ?? []).map((l) => l.entities));
        const blocks = doc.blocks ?? (doc.blocks = {});
        blocks[def.name] = def;
        // 2D-23: a block that also lives in the shared library is
        // redefined there too, so the next INSERT from the library — in
        // this drawing or any other — places the edited definition, not
        // the stale one. A document-only block (imported, never added to
        // the library) is left alone: the library is a curated catalog,
        // and importing a file must not silently stock it with that
        // file's blocks. The library model never carried attdefs (BLOCK
        // drops them the same way), so the sync is geometry-identical to
        // what BLOCK stores; the document copy keeps the attdefs.
        let libNote = "";
        if (blockLib.has(def.name)) {
          const prev = blockLib.get(def.name);
          blockLib.add(makeBlock(def.name, def.entities, def.base, doc.layers as any, def.description ?? prev?.description), true);
          libNote = persistBlockLib()
            ? " Library copy updated."
            : " Library copy updated in memory, but the browser refused to store it.";
        }
        touchBlocks(blocks);
        setActiveBlocks(blocks);
        bindDocumentBlocks(doc);
        markDirty();
        logCmd(`BCLOSE: block "${def.name}" redefined (${def.entities.length} object(s), base ${def.base.x}, ${def.base.y}) — ${count} reference(s) updated.${libNote}`);
      }
    } else {
      // 2D-22: session-authored dimension records go with the discarded geometry.
      dropSessionDims();
      logCmd(`BEDIT: discarded changes to "${be.session.name}".`);
    }
    ents = be.savedEnts;
    modelEnts = be.savedModelEnts;
    layoutI = be.savedLayoutI;
    bounds = be.savedBounds;
    modelBounds = be.savedModelBounds;
    undoStack.length = be.savedUndoDepth;
    redoStack.length = 0;
    sel.clear();
    selected = -1;
    pts = [];
    drawn = [];
    activeViewport = null;
    clearModState();
    setTool("select");
    beditEl.style.display = "none";
    rebuildIndex();
    buildTabs();
    buildLayers();
    showProps();
    updateStatus();
    draw();
  }

  async function insertBlockCmd(preselect?: string): Promise<void> {
    if (!doc) { logCmd("INSERT: open or start a drawing first."); return; }
    const nativeNames = Object.keys(doc.blocks ?? {}).filter((n) => !n.startsWith("*"));
    const names = [...new Set([...nativeNames, ...blockLib.names()])];
    if (!names.length) {
      logCmd("INSERT: no blocks yet. Use BLOCK on selected objects, or 'Insert file as block' to bring in a DWG / DXF.");
      uiAlert("There are no blocks yet. Create one with BLOCK (select objects first), or use Insert file as block on the Insert tab.");
      return;
    }
    const lastScale = Number(localStorage.getItem("obs.cad.insScale")) || 1;
    const label = (n: string): string => {
      const nd = doc!.blocks?.[n];
      return nd ? `${n} — ${nd.entities.length} obj${nd.attdefs.length ? `, ${nd.attdefs.length} attr` : ""}` : `${n} — library`;
    };
    const r = await openFormModal({
      title: "Insert Block",
      fields: [
        { kind: "select", key: "name", label: "Block", options: names.map((n) => [n, label(n)] as [string, string]), default: preselect && names.includes(preselect) ? preselect : names[0] },
        { kind: "number", key: "scale", label: "Scale", default: lastScale, min: 0.000001, step: 0.1, hint: "Uniform scale about the base point." },
        { kind: "number", key: "rot", label: "Rotation", default: 0, unit: "°" },
        { kind: "number", key: "cols", label: "Columns (MINSERT)", default: 1, min: 1, step: 1 },
        { kind: "number", key: "rows", label: "Rows (MINSERT)", default: 1, min: 1, step: 1 },
        { kind: "number", key: "dx", label: "Column spacing", default: 0 },
        { kind: "number", key: "dy", label: "Row spacing", default: 0 },
        { kind: "select", key: "layer", label: "Layer", options: [["", "Current layer"], ...doc.layers.map((l) => [l.name, l.name] as [string, string])], default: "" },
      ],
      submitLabel: "Place",
    });
    if (!r) { logCmd("INSERT cancelled."); return; }
    const nm = String(r.name);
    try {
      if (!doc.blocks?.[nm]) {
        // Library block: materialise it as a native definition once, then reference it.
        const lib = blockLib.get(nm);
        if (!lib) { logCmd("INSERT: block not found."); return; }
        ensureDocLayers(lib.layers as any);
        BE.createBlock(doc, nm, lib.entities, { base: lib.base });
      }
      const def = doc.blocks![nm]!;
      let values: Record<string, string> | undefined;
      const prompts = def.attdefs.filter((a) => !a.constant);
      if (prompts.length) {
        const a = await openFormModal({
          title: `Attributes — ${def.name}`,
          fields: prompts.map((p, i) => ({ kind: "text" as const, key: `a${i}`, label: p.prompt || p.tag, default: p.defaultValue })),
          submitLabel: "OK",
        });
        if (!a) { logCmd("INSERT cancelled."); return; }
        values = {};
        prompts.forEach((p, i) => { values![p.tag] = String(a[`a${i}`] ?? ""); });
      }
      const scale = Number(r.scale), rot = Number(r.rot) || 0;
      const ref = BE.makeInsert(doc, def.name, { x: 0, y: 0 }, {
        scale, rotation: rot, layer: String(r.layer) || currentLayer, values,
        columns: Number(r.cols) || 1, rows: Number(r.rows) || 1, columnSpacing: Number(r.dx) || 0, rowSpacing: Number(r.dy) || 0,
      });
      try { localStorage.setItem("obs.cad.insScale", String(scale)); } catch { /* */ }
      beginPlacement([ref], { x: 0, y: 0 }, "INSERT");
    } catch (err) { logCmd(`INSERT failed: ${(err as Error).message}`); }
  }

  async function wblockCmd(): Promise<void> {
    if (!doc) { logCmd("WBLOCK: open or start a drawing first."); return; }
    let def: BlockDef | undefined;
    if (sel.size) {
      const list = [...sel].map((i) => ents[i]).filter(Boolean);
      const b = idx ? M.bboxOfSet(idx, sel) : null;
      const r = await openFormModal({
        title: "Write Block",
        subtitle: `${list.length} object(s) selected`,
        fields: [
          { kind: "text", key: "name", label: "File name", default: `Block${blockLib.size + 1}`, validate: (v) => validateBlockName(String(v)) },
          { kind: "select", key: "base", label: "Base point (becomes 0,0)", options: blockBaseChoices(b), default: "ll" },
        ],
        submitLabel: "Save DXF",
      });
      if (!r) { logCmd("WBLOCK cancelled."); return; }
      if (list.some((e) => e.type === "INSERT")) {
        // References are written as references: nested definitions travel with them.
        try {
          const wd = BE.wblockDocument(doc, { entities: list, base: resolveBlockBase(String(r.base), b) });
          downloadDxf(wd, `${String(r.name).trim()}.dxf`);
          logCmd(`WBLOCK: wrote ${String(r.name).trim()}.dxf (${list.length} object(s), ${Object.keys(wd.blocks ?? {}).length} block definition(s)).`);
        } catch (err) { logCmd(`WBLOCK failed: ${(err as Error).message}`); }
        return;
      }
      try { def = makeBlock(String(r.name), list, resolveBlockBase(String(r.base), b), doc.layers as any); }
      catch (err) { logCmd(`WBLOCK failed: ${(err as Error).message}`); return; }
    } else if (blockLib.size) {
      const picked = await pickFromList("Write Block", "No objects selected. Export which library block?", blockLib.names().map((n) => ({ value: n, label: n })));
      if (!picked) { logCmd("WBLOCK cancelled."); return; }
      def = blockLib.get(picked);
    } else { logCmd(`WBLOCK: ${domT("0 found — select objects first.")}`); return; }
    if (!def) return;
    const fn = `${def.name}.dxf`;
    downloadDxf(blockToDocument(def, doc.units), fn);
    logCmd(`WBLOCK: wrote ${fn} (${def.entities.length} objects, base point at 0,0).`);
  }

  async function blockLibraryCmd(): Promise<void> {
    if (!blockLib.size) { logCmd("BLOCKLIB: no blocks yet. Select objects and run BLOCK."); uiAlert("The block library is empty. Select objects and run BLOCK to add one."); return; }
    await showTableDialog(
      "Block library",
      ["Name", "Objects", "Size", "Base point", "Description"],
      blockLib.names().map((n) => { const d = blockLib.get(n)!; const ex = blockExtent(d); return [n, d.entities.length, ex ? `${fmt(ex.w)} × ${fmt(ex.h)}` : "-", `${fmt(d.base.x)}, ${fmt(d.base.y)}`, d.description ?? ""]; }),
      `${blockLib.size} block(s) — shared by every drawing in this browser`,
    );
    const pick = await pickFromList("Block library", "Choose a block to work with (Cancel to close)", blockLib.names().map((n) => ({ value: n, label: n })));
    if (!pick) return;
    const act = await pickFromList(`Block "${pick}"`, "Action", [
      { value: "insert", label: "Insert into the drawing" },
      { value: "rename", label: "Rename" },
      { value: "export", label: "Export as DXF file" },
      { value: "delete", label: "Delete from the library" },
    ], "insert");
    if (act === "insert") await insertBlockCmd(pick);
    else if (act === "export") {
      const d = blockLib.get(pick)!;
      downloadDxf(blockToDocument(d, doc?.units), `${d.name}.dxf`);
      logCmd(`BLOCKLIB: exported ${d.name}.dxf`);
    } else if (act === "rename") {
      const nn = await promptLine("Rename block", "New name", pick);
      if (!nn) return;
      try { blockLib.rename(pick, nn); persistBlockLib(); logCmd(`BLOCKLIB: "${pick}" renamed to "${nn.trim()}".`); }
      catch (err) { logCmd(`BLOCKLIB: ${(err as Error).message}`); uiAlert((err as Error).message); }
    } else if (act === "delete") {
      if (await confirmDialog("Delete block", `Delete "${pick}" from the library? Copies already in drawings are not affected.`)) {
        blockLib.remove(pick); persistBlockLib(); logCmd(`BLOCKLIB: "${pick}" deleted.`);
      }
    }
  }

  /* ── HATCHEDIT — restyle or remove hatches from the current selection ── */
  function hatchEditCmd(arg?: string): void {
    if (!doc) {
      logCmd("HATCHEDIT: open or start a drawing first.");
      return;
    }
    const remove = arg === "REMOVE";
    const applyStored = arg === "APPLY";
    // Bare HATCHEDIT reports. It used to apply the palette's stored pattern to
    // the selection, so selecting a hatch to look at it overwrote the pattern
    // the user wanted to keep — data loss, not an edit.
    if (arg && !remove && !applyStored) {
      const parts = arg.split(/\s+/).filter(Boolean);
      const p = parts[0];
      if (!isKnownHatchPattern(p)) {
        logCmd(`HATCHEDIT: unknown pattern "${p}" — patterns: ${HATCH_PATTERN_NAMES.join(", ")}.`);
        return;
      }
      hatchDefaults.pattern = p;
      if (parts[1] != null) {
        const s = Number(parts[1]);
        if (!(s > 0)) {
          logCmd("HATCHEDIT: the scale must be a positive number.");
          return;
        }
        hatchDefaults.scale = s;
      }
      if (parts[2] != null) {
        const a = Number(parts[2]);
        if (!Number.isFinite(a)) {
          logCmd("HATCHEDIT: the angle must be a number in degrees.");
          return;
        }
        hatchDefaults.angle = a;
      }
      saveHatchDefaults();
    }
    const targets = [...sel]
      .map((i) => ents[i])
      .filter((e): e is Extract<DxfEntity, { type: "LWPOLYLINE" }> => !!e && e.type === "LWPOLYLINE" && e.closed === true && !!e.hatch);
    if (!targets.length) {
      logCmd(
        remove
          ? "HATCHEDIT REMOVE: no hatched object selected — click a hatch fill or its boundary edge first."
          : "HATCHEDIT: no hatched object selected — select one (a hatch fill picks on its inside), then HATCHEDIT reports it and HATCHEDIT <pattern> [scale] [angle] changes it.",
      );
      return;
    }
    if (!arg) {
      // Report what is selected and change nothing.
      const facts: HatchFacts[] = targets.map((e) => ({
        pattern: e.hatch?.pattern,
        scale: e.hatch?.scale,
        angle: e.hatch?.angle,
        solid: e.hatch?.solid,
        gradient: !!e.hatch?.gradient,
        gradientName: e.hatch?.gradient?.name,
        wipeout: e.hatch?.wipeout,
      }));
      logCmd(hatchReportLine(facts));
      return;
    }
    const after = targets.map((e) =>
      remove ? ({ ...e, hatch: undefined } as DxfEntity) : ({ ...e, hatch: authoredHatchFor(e.hatch?.loops.length ? e.hatch.loops : [e.points]) } as DxfEntity),
    );
    commitReplace(targets, after);
    logCmd(
      remove
        ? `HATCHEDIT REMOVE: hatch stripped from ${targets.length} object(s).`
        : `HATCHEDIT: ${hatchLabel()} applied to ${targets.length} hatch(es).`,
    );
  }

  /* ── Hatch & Boundary panel — pattern gallery with live previews ── */
  let hatchPanelEl: HTMLDivElement | null = null;
  function closeHatchPanel(): void {
    hatchPanelEl?.remove();
    hatchPanelEl = null;
  }
  function showHatchPalette(): void {
    if (!doc) {
      logCmd("HATCH: open or start a drawing first.");
      return;
    }
    closeHatchPanel();
    const panel = document.createElement("div");
    panel.className = "obs-hatch-panel";
    panel.style.cssText = [
      "position:fixed", "top:84px", "right:16px", "z-index:90000",
      "width:300px", "max-height:min(640px,80vh)", "overflow-y:auto",
      "background:#1c1e28", "color:#e8eaf0", "border:1px solid #2a2e3a",
      "border-radius:10px", "box-shadow:0 24px 60px rgba(0,0,0,.65)",
      "font:12px system-ui,-apple-system,'Segoe UI',Roboto,sans-serif",
      "user-select:none",
    ].join(";");
    hatchPanelEl = panel;

    const header = document.createElement("div");
    header.style.cssText = "display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #2a2e3a;background:#181a23;cursor:grab;border-radius:10px 10px 0 0";
    header.innerHTML = `<div style="flex:1;font-weight:700;font-size:13px">Hatch &amp; Boundaries</div>`;
    const closeBtn = document.createElement("button");
    closeBtn.textContent = "✕";
    closeBtn.style.cssText = "width:24px;height:24px;border-radius:4px;background:transparent;color:#94a3b8;border:1px solid #2a2e3a;cursor:pointer";
    closeBtn.onclick = () => closeHatchPanel();
    header.appendChild(closeBtn);
    panel.appendChild(header);

    const body = document.createElement("div");
    body.style.cssText = "padding:10px 12px;display:flex;flex-direction:column;gap:10px";
    panel.appendChild(body);

    const grid = document.createElement("div");
    grid.style.cssText = "display:grid;grid-template-columns:repeat(4,1fr);gap:6px";
    body.appendChild(grid);

    const tiles: Array<{ name: string; canvas: HTMLCanvasElement }> = [];
    const paintTile = (canvas: HTMLCanvasElement, name: string): void => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const w = canvas.width, h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "#14161e";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = hatchDefaults.pattern === name ? "#4f7cff" : "#8a93a5";
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
      if (name === "SOLID") {
        ctx.fillStyle = "#c9d1e0";
        ctx.fillRect(3, 3, w - 6, h - 6);
        return;
      }
      // The preview draws exactly what the drawing gets: the library families
      // transformed by the current scale/angle, clipped to the tile.
      const fams = drawingFamiliesForPreview(name);
      if (!fams) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(2, 2, w - 4, h - 4);
      ctx.clip();
      ctx.strokeStyle = "#c9d1e0";
      ctx.lineWidth = Math.max(0.6, Math.min(1.4, hatchDefaults.scale));
      const step = 12 / Math.max(0.35, Math.min(6, hatchDefaults.scale)) / 4;
      const box = { minX: 0, minY: 0, maxX: w * step, maxY: h * step };
      ctx.beginPath();
      for (const sg of M.hatchPatternLineSegments(box, fams, 400)) {
        ctx.moveTo((sg[0] / step), (sg[1] / step));
        ctx.lineTo((sg[2] / step), (sg[3] / step));
      }
      ctx.stroke();
      ctx.restore();
    };
    for (const name of HATCH_PATTERN_NAMES) {
      const tile = document.createElement("div");
      tile.style.cssText = "display:flex;flex-direction:column;gap:2px;align-items:center;cursor:pointer";
      const canvas = document.createElement("canvas");
      canvas.width = 60;
      canvas.height = 44;
      canvas.style.cssText = "border-radius:4px";
      tile.appendChild(canvas);
      const label = document.createElement("div");
      label.textContent = name;
      label.style.cssText = "font-size:9px;color:#94a3b8;text-align:center;line-height:1.1";
      tile.appendChild(label);
      tile.onclick = () => {
        hatchDefaults.pattern = name;
        saveHatchDefaults();
        refreshTiles();
      };
      grid.appendChild(tile);
      tiles.push({ name, canvas });
    }
    const refreshTiles = (): void => {
      for (const t of tiles) paintTile(t.canvas, t.name);
      status.textContent = `Pattern ${hatchDefaults.pattern} · scale ${hatchDefaults.scale} · angle ${hatchDefaults.angle}°`;
    };
    const drawingFamiliesForPreview = (name: string): HatchFamilyDef[] | null => {
      const def = patternDefinition(name);
      return def ? transformToDrawingSpace(def, hatchDefaults.angle, hatchDefaults.scale * 2) : null;
    };

    const controls = document.createElement("div");
    controls.style.cssText = "display:flex;gap:8px";
    const mkNum = (label: string, value: number, on: (v: number) => void): HTMLInputElement => {
      const wrap = document.createElement("div");
      wrap.style.cssText = "flex:1;display:flex;flex-direction:column;gap:2px";
      const l = document.createElement("div");
      l.textContent = label;
      l.style.cssText = "font-size:10px;color:#94a3b8";
      wrap.appendChild(l);
      const input = document.createElement("input");
      input.type = "number";
      input.value = String(value);
      input.step = "0.1";
      input.min = label === "Angle (°)" ? "-360" : "0.01";
      input.style.cssText = "width:100%;background:#12141b;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:4px 6px;font:12px inherit";
      input.onchange = () => {
        const v = Number(input.value);
        if (!Number.isFinite(v) || (label !== "Angle (°)" && !(v > 0))) return;
        on(v);
        saveHatchDefaults();
        refreshTiles();
      };
      wrap.appendChild(input);
      return input as HTMLInputElement;
    };
    controls.appendChild(mkNum("Scale", hatchDefaults.scale, (v) => { hatchDefaults.scale = v; }));
    controls.appendChild(mkNum("Angle (°)", hatchDefaults.angle, (v) => { hatchDefaults.angle = v; }));
    body.appendChild(controls);

    // Island detection: AutoCAD's three styles as one row of toggles, so the
    // pick's behaviour is visible before anyone reads the command line.
    const islandRow = document.createElement("div");
    islandRow.style.cssText = "display:flex;gap:6px;align-items:center";
    const islandLabel = document.createElement("div");
    islandLabel.textContent = "Islands";
    islandLabel.style.cssText = "font-size:10px;color:#94a3b8;min-width:42px";
    islandRow.appendChild(islandLabel);
    const islandTips: Record<IslandStyle, string> = {
      normal: "Alternate the fill between the boundary and each island",
      outer: "Stop at the first level of islands",
      ignore: "Fill straight over the islands",
    };
    const islandBtns: Array<{ style: IslandStyle; el: HTMLButtonElement }> = [];
    const paintIslands = (): void => {
      for (const { style, el } of islandBtns) {
        const on = hatchDefaults.island === style;
        el.style.background = on ? "#2b5bd7" : "#232633";
        el.style.borderColor = on ? "#3f6dff" : "#2a2e3a";
        el.style.color = on ? "#fff" : "#e8eaf0";
      }
    };
    for (const style of ISLAND_STYLES) {
      const b = document.createElement("button");
      b.textContent = style.toUpperCase();
      b.title = islandTips[style];
      b.setAttribute("data-island", style);
      b.style.cssText = "flex:1;padding:5px 4px;border-radius:6px;cursor:pointer;font:11px inherit;font-weight:600;background:#232633;border:1px solid #2a2e3a;color:#e8eaf0";
      b.onclick = () => {
        hatchDefaults.island = style;
        saveHatchDefaults();
        paintIslands();
        status.textContent = `Island detection ${style} — ${islandTips[style].toLowerCase()}.`;
      };
      islandBtns.push({ style, el: b });
      islandRow.appendChild(b);
    }
    paintIslands();
    body.appendChild(islandRow);

    // Gradient fills: the five types the renderer draws, with the two colours
    // and the angle. Clicking a type arms the pick with the ramp.
    const gradWrap = document.createElement("div");
    gradWrap.style.cssText = "display:flex;flex-direction:column;gap:6px;border-top:1px solid #2a2e3a;padding-top:8px";
    const gradHead = document.createElement("div");
    gradHead.textContent = "Gradient";
    gradHead.style.cssText = "font-size:10px;color:#94a3b8";
    gradWrap.appendChild(gradHead);
    const gradRow = document.createElement("div");
    gradRow.style.cssText = "display:flex;gap:6px";
    const gradColors: [HTMLInputElement, HTMLInputElement] = [document.createElement("input"), document.createElement("input")];
    for (const input of gradColors) {
      input.type = "color";
      input.value = "#1d4ed8";
      input.style.cssText = "flex:1;height:24px;background:#12141b;border:1px solid #2a2e3a;border-radius:4px;padding:0";
    }
    gradColors[1].value = "#f59e0b";
    const gradAngle = document.createElement("input");
    gradAngle.type = "number";
    gradAngle.value = "0";
    gradAngle.step = "5";
    gradAngle.title = "Gradient angle in degrees";
    gradAngle.style.cssText = "width:64px;background:#12141b;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:3px 5px;font:11px inherit";
    const gradBtnRow = document.createElement("div");
    gradBtnRow.style.cssText = "display:flex;gap:6px;flex-wrap:wrap";
    const armGradient = (type: string): void => {
      const c1 = parseGradientColor(gradColors[0].value) ?? 0x1d4ed8;
      const c2 = parseGradientColor(gradColors[1].value) ?? 0xf59e0b;
      const angle = Number(gradAngle.value) || 0;
      hatchDefaults.gradient = { name: type, colors: [c1, c2], angle };
      saveHatchDefaults();
      hatchMode = "fill";
      setTool("hatch");
      status.textContent = `Gradient ${type} ${gradientHex(c1)} to ${gradientHex(c2)} at ${angle}deg - pick inside an enclosed area.`;
    };
    for (const type of ["LINEAR", "CYLINDER", "INVCYLINDER", "SPHERICAL", "HEMISPHERICAL"]) {
      const b = document.createElement("button");
      b.textContent = type === "INVCYLINDER" ? "INV CYL" : type === "HEMISPHERICAL" ? "HEMI" : type;
      b.title = `Gradient fill, ${type.toLowerCase()}`;
      b.setAttribute("data-gradient", type);
      b.style.cssText = "flex:1;padding:5px 4px;border-radius:6px;cursor:pointer;font:10px inherit;font-weight:600;background:#232633;border:1px solid #2a2e3a;color:#e8eaf0";
      b.onclick = () => armGradient(type);
      gradBtnRow.appendChild(b);
    }
    gradRow.appendChild(gradColors[0]);
    gradRow.appendChild(gradColors[1]);
    gradRow.appendChild(gradAngle);
    gradWrap.appendChild(gradRow);
    gradWrap.appendChild(gradBtnRow);
    body.appendChild(gradWrap);

    const mkBtn = (label: string, onClick: () => void, accent = false): HTMLButtonElement => {
      const b = document.createElement("button");
      b.textContent = label;
      b.style.cssText = [
        "width:100%", "padding:7px 8px", "border-radius:6px", "cursor:pointer",
        "font:12px inherit", "font-weight:600",
        accent
          ? "background:#2b5bd7;border:1px solid #3f6dff;color:#fff"
          : "background:#232633;border:1px solid #2a2e3a;color:#e8eaf0",
      ].join(";");
      b.onclick = onClick;
      return b;
    };

    const btnRow1 = document.createElement("div");
    btnRow1.style.cssText = "display:flex;gap:8px";
    btnRow1.appendChild(
      mkBtn("Pick inside an area", () => {
        hatchMode = "fill";
        setTool("hatch");
        status.textContent = "Pick inside an enclosed area, or pick a closed polyline. Esc ends.";
      }, true),
    );
    body.appendChild(btnRow1);
    const btnRow2 = document.createElement("div");
    btnRow2.style.cssText = "display:flex;gap:8px";
    btnRow2.appendChild(
      mkBtn("Boundary only", () => {
        hatchMode = "boundary";
        setTool("hatch");
        status.textContent = "Pick a point — the outline becomes a closed polyline, no fill. Esc ends.";
      }),
    );
    btnRow2.appendChild(
      mkBtn("Edit hatch", () => {
        hatchEditCmd();
        closeHatchPanel();
      }),
    );
    body.appendChild(btnRow2);
    const btnRow3 = document.createElement("div");
    btnRow3.style.cssText = "display:flex;gap:8px";
    btnRow3.appendChild(
      mkBtn("Remove hatch", () => {
        hatchEditCmd("REMOVE");
        closeHatchPanel();
      }),
    );
    body.appendChild(btnRow3);

    const status = document.createElement("div");
    status.style.cssText = "font-size:10px;color:#8a93a5;line-height:1.35;border-top:1px solid #2a2e3a;padding-top:8px";
    body.appendChild(status);
    refreshTiles();

    // Drag by the header; remember the spot for this browser.
    let drag: { dx: number; dy: number } | null = null;
    header.addEventListener("pointerdown", (e) => {
      const r = panel.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      header.setPointerCapture(e.pointerId);
    });
    header.addEventListener("pointermove", (e) => {
      if (!drag) return;
      panel.style.left = `${Math.max(0, e.clientX - drag.dx)}px`;
      panel.style.top = `${Math.max(0, e.clientY - drag.dy)}px`;
      panel.style.right = "auto";
    });
    header.addEventListener("pointerup", () => { drag = null; });

    document.body.appendChild(panel);
    logCmd("HATCH: pattern panel open — pick a pattern, then pick inside an area or a closed polyline.");
  }

  async function importSvgFile(f: File): Promise<void> {
    if (!doc) { logCmd("SVGIMPORT: open or start a drawing first."); return; }
    try {
      const text = await f.text();
      const sc = await promptLine("SVG import", "Drawing units per SVG unit (SVG pixels: 1 px = this many units)", localStorage.getItem("obs.cad.svgScale") || "1");
      if (sc == null) { logCmd("SVGIMPORT cancelled."); return; }
      const scale = parseFloat(sc);
      if (!(scale > 0)) { logCmd("SVGIMPORT: the scale must be a positive number."); return; }
      try { localStorage.setItem("obs.cad.svgScale", String(scale)); } catch { /* */ }
      const res = importSvg(text, { layer: currentLayer, scale });
      if (!res.entities.length) { logCmd(`SVGIMPORT: ${f.name} has no lines, shapes or paths I can read.`); uiAlert(`${f.name} contains no importable geometry (text, images and styling are not imported).`); return; }
      let bb: M.BBox | null = null;
      for (const e of res.entities) { const eb = M.entityBBox(e); bb = bb ? M.unionBBox(bb, eb) : eb; }
      const skipped = Object.entries(res.skipped).map(([k, v]) => `${v} ${k}`).join(", ");
      logCmd(`SVGIMPORT: ${f.name} — ${res.entities.length} objects${skipped ? `; not imported: ${skipped}` : ""}.`);
      beginPlacement(res.entities, { x: bb!.minX, y: bb!.minY }, "SVGIMPORT");
    } catch (err) { logCmd(`SVGIMPORT failed: ${(err as Error).message}`); }
  }

  async function fieldCmd(): Promise<void> {
    if (!doc) { logCmd("FIELD: open or start a drawing first."); return; }
    const kind = await pickFromList("Insert Field", "Field", FIELD_KINDS.map((k) => ({ value: k.kind, label: k.label })), "date");
    if (!kind) return;
    try {
      const value = evaluateField(kind as FieldKind, {
        now: new Date(), drawingName: name || base(), entityCount: modelEnts.length, layerCount: doc.layers.length,
        selected: [...sel].map((i) => ents[i]).filter(Boolean),
      });
      const span = bounds ? Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) : 100;
      const guess = Number((span / 100).toPrecision(2)) || 2.5;
      const h = await promptLine("Field text height", `Text will read "${value}". Height in drawing units`, String(guess));
      if (h == null) return;
      const height = parseFloat(h);
      if (!(height > 0)) { logCmd("FIELD: the height must be a positive number."); return; }
      logCmd(`FIELD: "${value}" (static text; run FIELD again to refresh).`);
      beginPlacement([{ type: "TEXT", layer: currentLayer, position: { x: 0, y: 0 }, height, value } as DxfEntity], { x: 0, y: 0 }, "FIELD");
    } catch (err) { logCmd(`FIELD: ${(err as Error).message}`); uiAlert((err as Error).message); }
  }

  /* ── INSERT: merge a DWG / DXF file into the current drawing ── */
  async function mergeCadFile(f: File): Promise<void> {
    // A9: a merge during BEDIT would land in the stashed model with its
    // undo act truncated on close (un-undoable) and nothing visible.
    if (blockEdit) { logCmd("IMPORT: not available inside BEDIT — close the session with BCLOSE first."); return; }
    if (!doc) return;
    status(`Importing ${f.name}…`);
    try {
      // A9: the merge honours NATIVEBLOCKS like the open path does — without
      // it every merge expanded INSERTs to plain geometry, so BEDIT could
      // never work on an imported drawing's references.
      const r = await readCadFile(f, { requireComplete: true, nativeBlocks: nativeBlocksOn() });
      const incoming = r.doc.entities.filter((e) => {
        const b = M.entityBBox(e);
        return Number.isFinite(b.minX + b.maxX + b.minY + b.maxY);
      });
      if (!incoming.length) throw new Error("the file has no drawable geometry");
      // A16: importing into a blank drawing IS the drawing (the file
      // input is the only open path most drawings take) — remember that
      // before the merge, so the session can be adopted below.
      const wasEmpty = modelEnts.length === 0 && ents.length === 0;
      // Merge the layer table — existing definitions win.
      const have = new Set(doc.layers.map((l) => l.name));
      for (const l of r.doc.layers) if (!have.has(l.name)) doc.layers.push({ ...l });
      for (const l of doc.layers) if (l.off || l.frozen) hidden.add(l.name);
      // A9: a merge carries the incoming block definitions too — without
      // them an imported INSERT references a definition the host does not
      // have, so it resolves to nothing and BEDIT cannot find it.
      // Existing definitions win, as with layers.
      if (r.doc.blocks) {
        const blocks = doc.blocks ?? (doc.blocks = {});
        for (const d of Object.values(r.doc.blocks)) {
          if (!findBlock(blocks, d.name)) blocks[d.name] = d;
        }
        setActiveBlocks(blocks);
        bindDocumentBlocks(doc);
        touchBlocks(blocks);
      }
      // A9: incoming entities are MODEL entities — land them in model space
      // even when a sheet is on screen (addEntities would bake them into
      // the sheet, the DWG geometry-baking defect).
      addModelEntities(incoming);
      // Carried-over invisible objects (DXF group 60) stay hidden here too.
      for (const e of incoming) if (e.invisible) hiddenEntities.add(e);
      buildLayers();
      // DIMSTYLE: a merge carries the file's dimension styles, which the reader
      // has already parsed. When the import IS the drawing they become its
      // styles; into an existing drawing the host's definitions win, as with
      // layers, and only names the host does not have arrive. Without this a
      // style saved with the drawing came back as the stock tick.
      const incomingStyles = r.doc.dimStyleTable && Object.keys(r.doc.dimStyleTable).length
        ? DIM.dimStylesFromDxf(r.doc)
        : [];
      if (incomingStyles.length) {
        if (wasEmpty) dimStyleList = incomingStyles;
        else {
          const haveStyle = new Set(dimStyleList.map((st) => st.name.toUpperCase()));
          for (const st of incomingStyles) if (!haveStyle.has(st.name.toUpperCase())) dimStyleList.push(st);
        }
        if (!dimStyleList.some((st) => st.name === currentDimStyleName)) currentDimStyleName = dimStyleList[0].name;
        logCmd(
          `DIMSTYLE: ${incomingStyles.length} style(s) from ${f.name} — ` +
          incomingStyles.map((st) => `${st.name} heads ${st.arrowType ?? "tick"}`).join(", ") + ".",
        );
      }
      logCmd(`IMPORT: merged ${f.name} — ${incoming.length} entities, ${r.doc.layers.length} layer definitions.`);
      // A merged drawing is the drawing the user is looking at, so the rasters
      // kept for it come back here too: the Images panel must not say "missing"
      // for a file that was supplied to this same drawing last session. The
      // merged file's own name is the key they were kept under.
      void hydrateSuppliedImages(sessionKeyFor(f.name));
      // Objects the file carries but this editor cannot draw are shown as
      // stand-in frames. Say so in the user's own terms, with the count and the
      // class of object, so a wall that came through as a placeholder is never
      // mistaken for a drawn wall.
      const proxies = r.doc.placeholders ?? {};
      const proxyCount = Object.values(proxies).reduce((a, b) => a + b, 0);
      if (proxyCount) {
        const classes = Object.entries(proxies)
          .sort((a, b) => b[1] - a[1])
          .map(([cls, n]) => (n > 1 ? `${n}× ${cls}` : cls))
          .join(", ");
        logCmd(
          `IMPORT: ${proxyCount} object(s) in ${f.name} are the file's own CAD objects (${classes}) and cannot be drawn here — ` +
          `each is shown as a dashed frame with its class name, at the size the file gives it.`,
        );
      }
      status(`${f.name} merged: ${incoming.length} entities`);
      setTimeout(() => status(""), 5000);
      // A16: a merge into a blank drawing adopts the file as the drawing.
      // Without a name, captureDrawingSession() early-returns and no
      // session (view, visibility, layer states) is ever persisted for
      // imported drawings; restoring the file's session brings its layer
      // states back. Merging into a non-empty drawing keeps the host's
      // name and states untouched.
      if (wasEmpty) {
        name = f.name;
        hooks.onTitle(name);
        // An import into a blank drawing IS the drawing, so the state the file
        // was saved with comes with it: its coordinate system and its own named
        // views, exactly as the open path takes them.
        if (r.doc.ucs) { doc.ucs = r.doc.ucs; docUcs = r.doc.ucs; ucsCmd(); }
        if (r.doc.namedViews?.length) { doc.namedViews = r.doc.namedViews; listNamedViews(); }
        if (r.doc.entities.some((e) => e.type === "IMAGE")) listImages();
        const restored = restoreDrawingSession(f.name);
        // An import into a blank drawing IS the drawing, and a blank drawing
        // sits on a 100 mm placeholder frame. Geometry drawn at real
        // coordinates therefore landed outside the visible area: nothing on
        // screen, and every pick answered "0 found" until the user ran ZOOM
        // EXTENTS. Open on the file's own extents, as the open path does, and
        // keep the file's saved view when it has one.
        if (!restored) {
          // Fit the same way the open path does: the file's geometry in view
          // space, so a file with something a million feet out still lands on
          // the drawing rather than on the outlier.
          openFitBounds = M.robustEntityBounds?.(modelEnts) ?? bounds;
          const boxes = M.primitiveBoxes(modelEnts);
          const fitted = boxes.length ? M.fitViewToGeometry?.(boxes, view.w, view.h, 0.06, uprightRot, null, true) : null;
          if (fitted) view = fitted;
          else if (openFitBounds) view = M.fitView(openFitBounds, view.w, view.h, 0.06, uprightRot);
          draw();
          updateStatus();
        }
        scheduleSessionSave();
      }
    } catch (err) {
      const msg = (err as Error).message;
      // A user cancel is not a failure: the reading overlay's Cancel button
      // stops the parse, so say cancelled instead of "IMPORT failed".
      if (/cancel/i.test(msg)) {
        logCmd(`IMPORT cancelled: ${f.name} — the read was stopped.`);
        status(`${f.name}: import cancelled`);
      } else {
        logCmd(`IMPORT failed: ${msg}`);
        status(`Could not import ${f.name}: ${msg}`);
      }
      setTimeout(() => status(""), 7000);
    }
  }

  /** NEW: discard the current document and start an empty one. */
  function newDrawing(): void {
    if (blockEdit) { logCmd("NEW: not available inside BEDIT — close the session with BCLOSE first."); return; }
    if (!doc) { startBlank(); return; }
    doc = null;
    name = "";
    startBlank();
    uprightRot = 0;
    view = M.fitView(modelBounds ?? { minX: 0, minY: 0, maxX: 100, maxY: 100 }, view.w, view.h, 0.06);
    draw();
    logCmd("NEW: blank drawing started (the previous drawing was abandoned — use QSAVE/SAVEAS next time to keep changes).");
  }

  /** GROUP: create/list/recall named selection groups (session scope). */
  function groupCmd(args: string[]): void {
    const key = (args[0] ?? "").trim().toUpperCase();
    if (!key) {
      if (!namedGroups.size) { logCmd("GROUP: none defined — select objects and run GROUP <name>."); return; }
      for (const [g, members] of namedGroups) logCmd(`  ${g}: ${members.length} object${members.length === 1 ? "" : "s"}`);
      return;
    }
    const existing = namedGroups.get(key);
    if (existing) {
      sel.clear();
      let n = 0;
      for (const i of existing) if (ents[i] && selAccept(i)) { sel.add(i); n++; }
      refreshSelCount(); // 2D-32
      draw();
      logCmd(`GROUP ${key}: selected ${n} object${n === 1 ? "" : "s"}.`);
      return;
    }
    if (!sel.size) { logCmd(`GROUP: nothing selected — select objects first, then GROUP ${key}.`); return; }
    namedGroups.set(key, [...sel]);
    logCmd(`GROUP ${key} created with ${sel.size} object${sel.size === 1 ? "" : "s"} — run GROUP ${key} to recall it.`);
  }

  const parseXY = (sv: string): { x: number; y: number } | null => {
    const m = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(sv ?? "");
    return m ? { x: parseFloat(m[1]), y: parseFloat(m[2]) } : null;
  };

  /** LIMITS: set/report the drawing limits rectangle (grid/plot reference). */
  function limitsCmd(args: string[]): void {
    if (!args.length) {
      if (!drawingLimits) { logCmd("LIMITS: not set — example: LIMITS 0,0 420,297"); return; }
      logCmd(`LIMITS: ${drawingLimits.minX},${drawingLimits.minY} to ${drawingLimits.maxX},${drawingLimits.maxY} (drawing units)`);
      return;
    }
    const a = parseXY(args[0] ?? ""), b = parseXY(args[1] ?? "");
    if (!a || !b) { logCmd("LIMITS: give two corners, e.g. LIMITS 0,0 420,297"); return; }
    drawingLimits = { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) };
    logCmd(`LIMITS set: ${drawingLimits.minX},${drawingLimits.minY} to ${drawingLimits.maxX},${drawingLimits.maxY}.`);
  }

  /** Replaces `before` entities with `after` (same arrays as the modify
   *  commits use) as ONE undo 'replace' act, then reindexes + redraws. */
  function applyDimReplace(before: DxfEntity[], after: DxfEntity[]): void {
    if (!before.length || !after.length) return;
    const rm = new Set(before);
    const at = ents.indexOf(before[0]);
    ents = ents.filter((e) => !rm.has(e));
    ents.splice(at < 0 ? ents.length : at, 0, ...after);
    if (modelEnts !== ents) {
      const at2 = modelEnts.indexOf(before[0]);
      modelEnts = modelEnts.filter((e) => !rm.has(e));
      modelEnts.splice(at2 < 0 ? modelEnts.length : at2, 0, ...after);
    }
    idx = M.buildIndex(ents, bounds ?? { minX: 0, minY: 0, maxX: 1, maxY: 1 });
    syncSpaceIndex();
    pushUndoAct({ type: "replace", before, after });
    markDirty();
    draw();
  }

  const selectedDimRecords = (): DIM.DimRecord[] => {
    const ids = new Set<string>();
    for (const i of sel) { const id = ents[i]?.meta?.dimId; if (id) ids.add(id); }
    return [...ids].map((id) => dimRecords.get(id)).filter((r): r is DIM.DimRecord => !!r);
  };

  /** Rebuilds a record's graphic (style/overrides/geometry may have changed). */
  function rebuildDim(recId: string): boolean {
    const rec = dimRecords.get(recId);
    if (!rec) return false;
    const old = DIM.entitiesOfDim(ents, recId);
    const style = dimStyleOf(rec);
    const fresh = DIM.buildDimEntities(rec, style, dimLabelFor(rec, style));
    if (!old.length || !fresh.length) return false;
    applyDimReplace(old, fresh);
    return true;
  }

  /** A linear/aligned record's dim-line normal (unit) and signed offset. */
  function dimNormalOf(rec: DIM.DimRecord): { nx: number; ny: number; off: number } {
    const dx = rec.p2.x - rec.p1.x, dy = rec.p2.y - rec.p1.y;
    if (rec.mode === "linear") {
      const ux = Math.abs(dx) >= Math.abs(dy) ? 1 : 0, uy = ux ? 0 : 1;
      const nx = -uy, ny = ux;
      return { nx, ny, off: (rec.placement.x - rec.p1.x) * nx + (rec.placement.y - rec.p1.y) * ny };
    }
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    return { nx, ny, off: (rec.placement.x - rec.p1.x) * nx + (rec.placement.y - rec.p1.y) * ny };
  }

  /** DIMSPACE: even spacing between selected linear/aligned dimensions. */
  function dimspaceCmd(args: string[]): void {
    const arg = (args[0] ?? "").trim().toUpperCase();
    const recs = selectedDimRecords().filter((r) => r.mode === "linear" || r.mode === "aligned");
    if (recs.length < 2) { logCmd("DIMSPACE: select at least two linear/aligned dimensions, then DIMSPACE <gap> (or DIMSPACE AUTO)."); return; }
    const st0 = dimStyleOf(recs[0]);
    const gap = arg === "AUTO" || !arg ? Math.max(st0.textHeight, st0.arrowSize) * 2.5 : parseFloat(arg);
    if (!(gap > 0)) { logCmd("DIMSPACE: give a positive gap in drawing units, e.g. DIMSPACE 10."); return; }
    const ordered = recs.map((r) => ({ r, ...dimNormalOf(r) })).sort((a, b) => a.off - b.off);
    let prev = ordered[0].off, spaced = 0;
    for (let k = 1; k < ordered.length; k++) {
      const { r, nx, ny } = ordered[k];
      const target = prev + gap;
      const cur = dimNormalOf(r).off;
      const moved = { x: r.placement.x + nx * (target - cur), y: r.placement.y + ny * (target - cur) };
      const rec = { ...r, placement: moved };
      dimRecords.set(rec.id, rec);
      if (rebuildDim(rec.id)) spaced++;
      prev = target;
    }
    draw();
    logCmd(spaced ? `DIMSPACE: spaced ${spaced} dimension${spaced === 1 ? "" : "s"} by ${gap} drawing units.` : "DIMSPACE: nothing to move (dimensions already at that spacing).");
  }

  /** DIMBREAK: gap-split dimension lines where selected geometry crosses. */
  function dimbreakCmd(): void {
    const recs = selectedDimRecords();
    if (!recs.length) { logCmd("DIMBREAK: select dimensions AND the crossing geometry, then run DIMBREAK."); return; }
    const breakers = [...sel].map((i) => ents[i]).filter((e): e is DxfEntity => !!e && !e.meta?.dimId);
    if (!breakers.length) { logCmd("DIMBREAK: also select the entities that cross the dimension lines (they keep the break)."); return; }
    const before: DxfEntity[] = [];
    const after: DxfEntity[] = [];
    for (const r0 of recs) {
      const dimlines = DIM.entitiesOfDim(ents, r0.id).filter((e): e is Extract<DxfEntity, { type: "LINE" }> => e.type === "LINE" && e.meta?.role === "dimline");
      if (!dimlines.length) continue;
      const st = dimStyleOf(r0);
      const gap = Math.max((st.arrowSize || 2.5) * 0.75, 1);
      for (const seg of dimlines) {
        const L = Math.hypot(seg.end.x - seg.start.x, seg.end.y - seg.start.y);
        if (L < 1e-9) continue;
        const ux = (seg.end.x - seg.start.x) / L, uy = (seg.end.y - seg.start.y) / L;
        const ts: number[] = [];
        for (const bk of breakers) {
          if (bk.type === "LINE") ts.push(...M.segmentIntersections(seg.start, seg.end, bk.start, bk.end).map((p) => (p.x - seg.start.x) * ux + (p.y - seg.start.y) * uy));
          else if (bk.type === "LWPOLYLINE") {
            const v = bk.points;
            for (let i = 0; i + 1 < v.length; i++) ts.push(...M.segmentIntersections(seg.start, seg.end, v[i], v[i + 1]).map((p) => (p.x - seg.start.x) * ux + (p.y - seg.start.y) * uy));
            if (v.length > 2 && (bk as { closed?: boolean }).closed) ts.push(...M.segmentIntersections(seg.start, seg.end, v[v.length - 1], v[0]).map((p) => (p.x - seg.start.x) * ux + (p.y - seg.start.y) * uy));
          }
          else if (bk.type === "CIRCLE") ts.push(...M.segmentCircleIntersections(seg.start, seg.end, bk.center, bk.radius).map((p) => (p.x - seg.start.x) * ux + (p.y - seg.start.y) * uy));
          else if (bk.type === "ARC") ts.push(...M.segmentCircleIntersections(seg.start, seg.end, bk.center, bk.radius, { startAngle: bk.startAngle, sweepDeg: M.arcSweepDeg(bk.startAngle, bk.endAngle) }).map((p) => (p.x - seg.start.x) * ux + (p.y - seg.start.y) * uy));
        }
        const hits = [...ts].filter((t) => t > 0 && t < L).sort((a, b) => a - b).filter((t, i, arr) => i === 0 || t - arr[i - 1] > 1e-6);
        if (!hits.length) continue;
        before.push(seg);
        const gt = Math.min(gap, L / 3);
        let cur = 0;
        const mk = (t0: number, t1: number): void => {
          if (t1 - t0 < 1e-6) return;
          after.push({ ...seg, start: { x: seg.start.x + ux * t0, y: seg.start.y + uy * t0 }, end: { x: seg.start.x + ux * t1, y: seg.start.y + uy * t1 } });
        };
        for (const t of hits) { mk(cur, t - gt); cur = Math.max(cur, t + gt); }
        mk(cur, L);
      }
    }
    if (before.length) {
      const gaps = after.length - before.length;
      applyDimReplace(before, after);
      logCmd(`DIMBREAK: broke ${before.length} dimension line${before.length === 1 ? "" : "s"} — ${gaps} gap${gaps === 1 ? "" : "s"} created.`);
    } else logCmd("DIMBREAK: no selected geometry crosses the selected dimension lines.");
  }

  /** DIMOVERRIDE: per-dimension style overrides (DOV). */
  function dimoverrideCmd(args: string[]): void {
    const recs = selectedDimRecords();
    if (!recs.length) {
      logCmd("DIMOVERRIDE: select dimensions, then DIMOVERRIDE <property> <value>. Properties: TEXTHEIGHT, ARROWSIZE, PRECISION, COLOR, SCALE, SUFFIX. DIMOVERRIDE CLEAR resets.");
      return;
    }
    const sub = (args[0] ?? "").toUpperCase();
    const val = args.slice(1).join(" ").trim();
    const num = (s: string): number | null => { const v = parseFloat(s); return Number.isFinite(v) ? v : null; };
    let ov: Partial<DIM.DimStyle> | null = null;
    if (sub === "CLEAR" || sub === "REMOVE") {
      let n = 0;
      for (const r of recs) if (dimOverrides.delete(r.id) && rebuildDim(r.id)) n++;
      logCmd(n ? `DIMOVERRIDE: overrides cleared on ${n} dimension${n === 1 ? "" : "s"}.` : "DIMOVERRIDE: no overrides to clear.");
      return;
    }
    if (sub === "SUFFIX") ov = { suffix: val };
    else if (sub === "TEXTHEIGHT") { const v = num(val); if (v !== null && v > 0) ov = { textHeight: v }; }
    else if (sub === "ARROWSIZE") { const v = num(val); if (v !== null && v > 0) ov = { arrowSize: v }; }
    else if (sub === "SCALE" || sub === "DIMSCALE" || sub === "DIMLFAC") { const v = num(val); if (v !== null && v > 0) ov = { linearScale: v }; }
    else if (sub === "PRECISION") { const v = num(val); if (v !== null && v >= 0 && v <= 8 && Number.isInteger(v)) ov = { precision: v }; }
    else if (sub === "COLOR") { const v = num(val); if (v !== null && v >= 1 && v <= 256 && Number.isInteger(v)) ov = { colorAci: v }; }
    if (!ov) { logCmd("DIMOVERRIDE: unknown property or value — TEXTHEIGHT, ARROWSIZE, PRECISION (0-8), COLOR (ACI 1-256), SCALE, SUFFIX <text>."); return; }
    for (const r of recs) {
      dimOverrides.set(r.id, { ...(dimOverrides.get(r.id) ?? {}), ...ov });
      rebuildDim(r.id);
    }
    logCmd(`DIMOVERRIDE: ${sub} = ${val || "(empty)"} applied to ${recs.length} dimension${recs.length === 1 ? "" : "s"}.`);
  }

  /** DIMDISASSOCIATE: detach selected dimensions from their geometry. */
  function dimdisassociateCmd(): void {
    const recs = selectedDimRecords();
    if (!recs.length) { logCmd("DIMDISASSOCIATE: select dimensions to detach them from their geometry."); return; }
    for (const r of recs) { dimRecords.delete(r.id); dimOverrides.delete(r.id); }
    draw();
    logCmd(`DIMDISASSOCIATE: ${recs.length} dimension${recs.length === 1 ? "" : "s"} detached — they no longer follow geometry (EXPLODE turns them into plain lines/text).`);
  }

  /** HYPERLINK: attach/list/remove a URL on selected objects. */
  function hyperlinkCmd(args: string[]): void {
    if (!sel.size) { logCmd("HYPERLINK: select objects, then HYPERLINK <url> — or HYPERLINK REMOVE to clear."); return; }
    const arg = (args[0] ?? "").trim();
    if (!arg) {
      let n = 0;
      for (const i of sel) { const e = ents[i]; const h = e?.meta?.hyperlink; if (h) { logCmd(`  ${e.type}: ${h}`); n++; } }
      logCmd(n ? `${n} hyperlink(s) in the selection.` : "HYPERLINK: none in the selection — HYPERLINK <url> attaches one, HYPERLINK REMOVE clears.");
      return;
    }
    if (arg.toUpperCase() === "REMOVE" || arg.toUpperCase() === "DELETE") {
      let n = 0;
      for (const i of sel) {
        const e = ents[i];
        if (e?.meta?.hyperlink) { const { hyperlink, ...rest } = e.meta; e.meta = rest; n++; }
      }
      markDirty(); draw();
      logCmd(n ? `HYPERLINK: removed ${n} hyperlink(s).` : "HYPERLINK: none to remove.");
      return;
    }
    let n = 0;
    for (const i of sel) { const e = ents[i]; if (e) { e.meta = { ...(e.meta ?? {}), hyperlink: arg }; n++; } }
    markDirty(); draw();
    logCmd(`HYPERLINK: ${arg} attached to ${n} object(s) — HYPERLINK lists them, HYPERLINK REMOVE clears.`);
  }

  /** QDIM: quick aligned dimensions on every selected LINE. */
  function qdim(): void {
    if (!sel.size) { logCmd("QDIM: select LINEs first, then run QDIM."); return; }
    const style = currentDimStyle();
    let made = 0;
    for (const i of sel) {
      const e = ents[i];
      if (!e || e.type !== "LINE") continue;
      const p1 = { x: e.start.x, y: e.start.y }, p2 = { x: e.end.x, y: e.end.y };
      const dx = p2.x - p1.x, dy = p2.y - p1.y, len = Math.hypot(dx, dy);
      if (len < 1e-9) continue;
      const off = Math.max(len * 0.08, 1);
      const nx = -dy / len, ny = dx / len;
      const rec: DIM.DimRecord = {
        id: `qdim-${dimSeq++}`,
        styleName: style.name,
        mode: "aligned",
        layer: e.layer || "0",
        p1, p2,
        placement: { x: (p1.x + p2.x) / 2 + nx * off, y: (p1.y + p2.y) / 2 + ny * off },
      };
      const entities = commitDimRecord(rec);
      if (entities.length) { addEntities(entities); made++; }
    }
    draw();
    logCmd(made ? `QDIM: created ${made} aligned dimension${made === 1 ? "" : "s"}.` : "QDIM: no LINEs in the selection.");
  }

  /* ── New Drawing: an empty, immediately drawable document ── */
  function startBlank(): void {
    if (doc) return;
    doc = { units: "mm", layers: [{ name: "0", color: 7 }], entities: [], linetypes: {}, sourceFormat: "cad-engine" };
    dimStyleList = DIM.defaultDimStyles();
    currentDimStyleName = dimStyleList[0].name;
    relations.length = 0;
    name = "";
    modelEnts = doc.entities;
    publishCadDoc();
    modelBounds = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
    modelIdx = M.buildIndex(modelEnts, modelBounds);
    layoutIdxCache.clear();
    hidden.clear();
    markups = [];
    results = [];
    drawn = [];
    origin = null;
    cmp = null;
    emptyEl.style.display = "none";
    $<HTMLInputElement>("lf").value = "";
    fillMenus();
    buildTabs();
    activate(-1);
    setTool("select");
    showMeas();
    markSaved();
    updateStatus();
    draw();
  }

  function buildBar2() {
    tools2.innerHTML =
      rg(
        "Show",
        rb("text", "Text", `data-a="tText"`, "Show or hide text", "on") +
          rb("filled-region", "Hatch", `data-a="tHatch"`, "Show or hide hatches", "on") +
          rb("insulation", "Linetypes", `data-a="tLt"`, "Show or hide linetypes", "on"),
        "",
        "",
        "view",
      ) +
      rg(
        "Markup Files",
        rb("save", "Save", `data-a="save-mk"`, "Save all markups to JSON sidecar") +
          rb("folder-recent", "Load", `data-a="load-mk"`, "Load markups from a JSON sidecar"),
        "",
        "",
        "annotate",
      ) +
      rg(
        "Export",
        rb("file", "SVG", `data-a="svg"`, "Export SVG vector file") +
          rb("csv", "CSV", `data-a="csv"`, "Export measurements as CSV") +
          rb("quantification", "Takeoff", `data-a="takeoff"`, "Quantity takeoff by layer and type (CSV)") +
          rb("report", "Info", `data-a="info"`, "Drawing information"),
        "",
        "",
        "output",
      ) +
      rg(
        "Window",
        rb("issues", "Help", `data-a="help"`, "drawing workspace Shortcuts & Commands (?)") +
          rb("close", "Close", `data-a="close"`, "Close the drawing editor", "cadrb--danger"),
        "",
        "cadrg--end",
        "output",
      );    const q = <T extends HTMLElement>(a: string) => tools2.querySelector<T>(`[data-a=${a}]`)!;
    const flip = (a: string, on: boolean) => q(a).classList.toggle("on", on);
    q("tText").onclick = () => {
      showText = !showText;
      flip("tText", showText);
      draw();
    };
    q("tHatch").onclick = () => {
      showHatch = !showHatch;
      flip("tHatch", showHatch);
      draw();
    };
    q("tLt").onclick = () => {
      showLt = !showLt;
      flip("tLt", showLt);
      draw();
    };
    q("help").onclick = () => toggleHelp();
    q("close").onclick = () => hooks.requestClose();
    q("takeoff").onclick = doTakeoff;    q("save-mk").onclick = () => {
      const json = JSON.stringify({ version: 1, markups: markups }, null, 2);
      download(new Blob([json], { type: "application/json" }), base() + ".markups.json");
      logCmd("Saved " + markups.length + " markup(s) to " + base() + ".markups.json");
    };
    q("load-mk").onclick = () => {
      const inp = document.createElement("input");
      inp.type = "file";
      inp.accept = ".json";
      inp.onchange = () => {
        const f = inp.files?.[0];
        if (!f) return;
        void f.text().then((txt) => {
          // `.markups.json` is untrusted file input (#90): size, depth and
          // schema are enforced by safeLoad before anything reaches state.
          // A rejected file leaves the current markups untouched.
          const loaded = safeLoad(f.name, txt, MarkupsFileSchema);
          if (!loaded.ok) {
            logCmd(`Failed to load markups from ${f.name}: rejected (${loaded.error.stage}): ${loaded.error.issues.join("; ")} — your markups are unchanged.`);
            return;
          }
          markups = loaded.value.markups;
          draw();
          logCmd("Loaded " + markups.length + " markup(s) from " + f.name);
        }).catch((e) => {
          logCmd("Failed to read markups file: " + (e as Error).message);
        });
      };
      inp.click();
    };
    q("info").onclick = doInfo;
    q("svg").onclick = exportSvg;
    q("csv").onclick = () => {
      const lines = ["index,measurement"];
      results.forEach((r, i) => lines.push(`${i + 1},"${String(r).replace(/"/g, '""')}"`));
      download(new Blob([lines.join("\n")], { type: "text/csv" }), `${base()}-measurements.csv`);
    };
    // Shell A-menu / Quick Access dispatch forwards through the built buttons
    // (keeps toggle state in sync — tText etc. read their flags in the handler).
    for (const k of ["tText", "tHatch", "tLt", "help", "close", "takeoff", "save-mk", "load-mk", "info", "svg", "csv"]) {
      act2[k] = () => tools2.querySelector<HTMLElement>(`[data-a=${k}]`)?.click();
    }
  }

  buildBar();
  buildBar2();
  // New Drawing tabs start with a live, empty document — draw immediately.
  startBlank();
  (function markNewCadTools() {
    const mark = (btn: Element | null, tip: string) => {
      if (!btn) return;
      const el = btn as HTMLElement;
      if (el.querySelector(".obs-new-dot")) return;
      el.style.position = "relative";
      const dot = document.createElement("span");
      dot.className = "obs-new-dot";
      dot.title = tip;
      dot.style.cssText = "position:absolute;top:-2px;right:-2px;width:4px;height:4px;background:#22c55e;border-radius:50%;box-shadow:0 0 3px #22c55e;pointer-events:none;";
      el.appendChild(dot);
    };
    ["radius", "arc", "note", "leader", "calibrate"].forEach((t) => mark(tools.querySelector('[data-t="' + t + '"]'), "New tool"));
    ["takeoff", "save-mk", "load-mk"].forEach((a) => mark(tools2.querySelector('[data-a="' + a + '"]'), "New feature"));
  })();
  setTool("select");
  showProps();
  showMeas();
  updateStatus();
  resize();

  // Esc handling: guard checks this page and the whole shell (multi-document).

  // Esc from the 2D drawing view, stage, command bar, or anywhere while this
  // drawing page is the active CAD tab. Capture phase + stopImmediate so global
  // BIM Esc cannot leave CIRCLE/LINE running.
  const onCadEscCapture = (e: KeyboardEvent): void => {
    if (orbitMode) { setOrbitMode(false); }
    if (e.key !== "Escape") return;
    if (!shell || shell.style.display === "none") return;
    // Only the active drawing page handles Esc
    if (root.style.display === "none" || page.style.display === "none") return;
    if (!screenTypeActive && root.style.display === "none") return;

    const target = e.target as HTMLElement | null;
    // Don't fight modal dialogs outside CAD
    if (target?.closest?.("#obs-shortcut-editor, #obs-cad-alias-editor, .obs-form-modal-overlay, [role=dialog]")) {
      return;
    }

    e.preventDefault();
    e.stopImmediatePropagation();
    onEscape();
    try {
      cv.focus({ preventScroll: true });
    } catch {
      /* */
    }
  };
  window.addEventListener("keydown", onCadEscCapture, true);
  stageEl?.addEventListener("keydown", onCadEscCapture, true);
  cv.addEventListener("keydown", onCadEscCapture, true);

  // 2D-2: apply drafting-aid changes made outside this engine (the
  // main-shell status bar toggles the shared module). Only the active
  // tab applies live — an inactive tab syncs from the module when it is
  // activated (see activate()), so a stale tab can never publish its
  // old flags back through updateStatus. The subscription is never
  // removed (same as the window keydown listeners above); the handler
  // is guarded so a closed engine can never throw into other
  // subscribers.
  function syncDraftingAidsFromShared(): boolean {
    const next = Aids.getDraftingAids();
    let changed = false;
    if (snapOn !== next.osnap) { snapOn = next.osnap; changed = true; }
    if (gridSnapOn !== next.snap) { gridSnapOn = next.snap; changed = true; }
    if (orthoOn !== next.ortho) { orthoOn = next.ortho; changed = true; }
    if (polarOn !== next.polar) { polarOn = next.polar; changed = true; }
    if (otrackOn !== next.otrack) { otrackOn = next.otrack; changed = true; }
    if (dynOn !== next.dyn) { dynOn = next.dyn; changed = true; }
    if (lwtOn !== next.lwt) { lwtOn = next.lwt; changed = true; }
    if (ducsOn !== next.ducs) { ducsOn = next.ducs; changed = true; }
    if (showGrid !== next.grid) { showGrid = next.grid; changed = true; }
    return changed;
  }
  Aids.subscribeDraftingAids(() => {
    try {
      if (!screenTypeActive || root.style.display === "none") return;
      if (!syncDraftingAidsFromShared()) return;
      updateStatus();
      if (shell && shell.style.display !== "none") draw();
    } catch {
      /* a dead engine must never break other subscribers */
    }
  });

  const api: CadEngineApi = {
    load,
    close() {
      hooks.requestClose();
    },
    activate() {
      root.style.display = "flex";
      screenTypeActive = true;
      try {
        (window as any).__OBS_CTX__.features.cadOwnsEsc = () =>
          !!shell && shell.style.display !== "none" && root.style.display !== "none";
        (window as any).__OBS_CTX__.features.cadOwnsKeys = () =>
          screenTypeActive && !!shell && shell.style.display !== "none" && root.style.display !== "none";
      } catch {
        /* */
      }
      try {
        // Hotkey ownership: while a drawing tab is active the CAD editor owns
        // Ctrl+Shift+C (COPYCLIP) and Ctrl+Shift+V (PASTECLIP). App-level
        // handlers that bind the same combos (Clash Review, View Tools
        // Manager, Saved Views, Validation, VG dialog) stand down, so
        // cross-drawing Super Copy always reaches the engine.
        setCadHotkeyOwner(true);
      } catch {
        /* */
      }
      showRibbonEngine(ribbonWrap, api);
      // 2D-2: an inactive tab may have missed shared-state changes (e.g.
      // toggles made in the main-shell status bar while another drawing
      // was active) — re-read the shared aids before drawing, so this
      // tab can never publish stale flags back through updateStatus.
      syncDraftingAidsFromShared();
      updateStatus();
      resize();
      draw();
      // Super Copy awareness: switching drawing tabs tells you what is waiting
      // on the clipboard, so the Ctrl+C → tab → Ctrl+V flow is discoverable.
      const c = ensureClip();
      if (c && c.entities.length && doc) {
        logCmd(`Clipboard: ${c.entities.length} object(s)${c.sourceName ? ` from ${c.sourceName}` : ""} — Ctrl+V or Ctrl+Shift+V to paste into this drawing, Ctrl+Alt+V for original coordinates.`);
      }
      try { cv.focus({ preventScroll: true }); } catch { /* */ }
      // A20: this tab's document is now the current CAD drawing for the
      // BIM-side panels (batch plotter, sheets panel).
      publishCadDoc();
    },
    showLayout(index: number): boolean {
      // 2D-27: sheets-panel click-through. The closure's activate()
      // already refuses a switch during BEDIT (A9) — confirm the
      // switch landed instead of trusting the call.
      if (blockEdit) return false;
      if (!doc || !doc.layouts || index < 0 || index >= doc.layouts.length) return false;
      activate(index);
      return layoutI === index;
    },
    deactivate() {
      closeSelectionCycle();
      screenTypeActive = false;
      try {
        // Hand Ctrl+Shift+C / Ctrl+Shift+V back to the app-level handlers.
        setCadHotkeyOwner(false);
      } catch {
        /* */
      }
      try {
        const still = !!shell && shell.style.display !== "none";
        if ((window as any).__OBS_CTX__?.features?.cadOwnsEsc && !still) {
          delete (window as any).__OBS_CTX__.features.cadOwnsEsc;
        delete (window as any).__OBS_CTX__.features.cadRun;
        delete (window as any).__OBS_CTX__.features.cadDxfText;
        cadDxfTextProvider = null;
        }
        if ((window as any).__OBS_CTX__?.features?.cadOwnsKeys && !still) {
          delete (window as any).__OBS_CTX__.features.cadOwnsKeys;
        }
      } catch {
        /* */
      }
      try { closeDynamicCommand(); } catch { /* */ }
      root.style.display = "none";
    },
    isDirty: () => dirty,
    markSaved,
    copySelection,
    pasteClip,
    pasteOrig,
    hasClip: () => !!clip,
    saveDxf,
    saveDwg,
    fileName: () => name,
    focus: () => cv.focus({ preventScroll: true }),
    importLandXml: (f: File) => importLandXml(f),
    runCommandText: (text: string) => {
      executeDrawingCommand(text);
    },
    aiSnapshot: () => ({ tool: String(tool), entityCount: ents.length }),
    exec: (a: string) => {
      const f = act[a] ?? act2[a];
      if (f) f();
    },
  };
  registerRibbonEngine(ribbonWrap, api);
  return api;
}
