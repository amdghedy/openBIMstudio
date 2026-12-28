/** Shared types for the Drawings / DXF / DWG engine. */

export interface DxfPoint {
  x: number;
  y: number;
  z?: number;
}

export interface DxfLayer {
  name: string;
  color: number; // ACI color index 1-255
  /** 24-bit true colour (0xRRGGBB) from DXF group 420 — wins over ACI when present. */
  rgb?: number;
  lineType?: string;
  frozen?: boolean;
  locked?: boolean;
  /** Layer switched off (negative colour in DXF, "off" flag in DWG). */
  off?: boolean;
  /** Default lineweight in mm (DXF group 370 / 100); undefined = default. */
  lineweight?: number;
  /** Layer transparency in percent 0-90 (DXF group 440); 0/undefined = opaque. */
  transparency?: number;
  /** DXF group 290: does this layer plot? undefined = plots. */
  plot?: boolean;
}

import type { NativeCurve } from "./native-curves";

/** Fields every entity carries. */
interface DxfEntityBase {
  layer: string;
  /** ACI colour; undefined = BYLAYER. */
  color?: number;
  /** 24-bit true colour (0xRRGGBB) when the entity has one. */
  rgb?: number;
  /** Linetype name; undefined = BYLAYER. */
  lineType?: string;
  /** Lineweight in mm; undefined = BYLAYER. */
  lineweight?: number;
  /**
   * Elevation (DXF group 38): the Z of the entity's plane. 0/undefined
   * = the XY plane. Set by RECTANG's Elevation option (2D-8); the
   * LWPOLYLINE reader also recovers it from group 38 into the vertices.
   */
  elevation?: number;
  /**
   * Thickness (DXF group 39): extrusion depth along +Z. 0/undefined =
   * flat. Set by RECTANG's Thickness option (2D-8); the 2D viewer draws
   * the plan outline — there is no 3D extrusion view.
   */
  thickness?: number;
  /** Per-entity linetype scale (DXF group 48); undefined = 1. */
  ltScale?: number;
  /** Entity transparency in percent 0-90 (DXF group 440); 0/undefined = opaque. */
  transparency?: number;
  /**
   * DXF group 60 Invisible flag — the object-level hidden state produced by
   * HIDEOBJECTS / ISOLATEOBJECTS. Hidden entities are skipped by rendering,
   * picking and snapping; ENDISOLATE restores them. Persisted through QSAVE
   * so hidden state survives the save/open round trip.
   */
  invisible?: boolean;
  /**
   * In-memory grouping metadata — never written to DXF/DWG output. Dimensions
   * tag their constituent LINE/TEXT entities with a shared dimId + role so the
   * dimension can be restyled (DIMSTYLE) and re-measured associatively.
   *
   * mleaderId does the same for a MULTILEADER, which both readers explode into
   * leader line(s), an arrowhead and TEXT: the shared id keeps the pieces one
   * selectable object (see compound-objects.ts).
   */
  meta?: {
    dimId?: string;
    role?: "ext" | "dimline" | "arrow" | "text" | "leader";
    mleaderId?: string;
    hyperlink?: string;
  };
}

/** Hatch data carried on a closed polyline (`points` is the outer loop). */
export interface DxfHatch {
  solid: boolean;
  pattern?: string;
  /** Pattern angle in degrees. */
  angle?: number;
  /** Pattern scale (DXF group 41). */
  scale?: number;
  /** All boundary loops, outer first (even-odd fill). */
  loops: DxfPoint[][];
  /**
   * Island display style (DXF group 75): `normal` alternates the fill between
   * the boundary and each island, `outer` stops at the first level of
   * islands, `ignore` fills straight over them. Absent means normal.
   */
  islandStyle?: "normal" | "outer" | "ignore";
  /** Gradient fill (solid hatch with a colour ramp). Angle in radians; stop colours as 0xRRGGBB. */
  gradient?: { name: string; angle: number; shift: number; single: boolean; tint: number; stops: Array<{ pos: number; rgb: number }> };
  /**
   * Real pattern definition read from the file (acadrust engine): one entry
   * per pattern line family. Angles are radians in pattern space; `offset`
   * is the perpendicular spacing vector between lines; `dashes` alternate
   * dash/gap lengths along the line (positive dash, negative gap). When
   * present the renderer draws the actual ANSI/ISO pattern instead of a
   * generic fallback.
   */
  patternLines?: Array<{
    angle: number;
    base: [number, number];
    offset: [number, number];
    dashes: number[];
  }>;
  /**
   * Pattern-space marker for `patternLines`. True (authored hatches and DXF
   * HATCH imports): the families still carry the hatch's own angle/scale and
   * the renderer applies them before drawing. Absent (DWG imports via the
   * acadrust engine): the families are already in drawing space and the
   * renderer draws them as-is, while the DXF writer emits angle 0 / scale 1
   * so native CAD does not apply them twice.
   */
  patternSpace?: boolean;
  /** WIPEOUT: solid fill with the drawing background (masks what is behind it). */
  wipeout?: boolean;
}

export type DxfEntity =
  | (DxfEntityBase & {
      type: "LINE";
      start: DxfPoint;
      end: DxfPoint;
    })
  | (DxfEntityBase & {
      type: "RAY";
      /** Point the ray starts at. */
      start: DxfPoint;
      /** Direction of the infinite extension. */
      direction: DxfPoint;
    })
  | (DxfEntityBase & {
      type: "XLINE";
      /** A point on the infinite construction line. */
      start: DxfPoint;
      /** Direction of the line (both ways). */
      direction: DxfPoint;
    })
  | (DxfEntityBase & {
      type: "CIRCLE";
      center: DxfPoint;
      radius: number;
    })
  | (DxfEntityBase & {
      type: "ARC";
      center: DxfPoint;
      radius: number;
      startAngle: number; // degrees, counter-clockwise
      endAngle: number;
    })
  | (DxfEntityBase & {
      type: "LWPOLYLINE";
      points: DxfPoint[];
      closed?: boolean;
      /**
       * Bulge of the segment starting at vertex i (tan of a quarter of the
       * included angle; + = counter-clockwise from vertex i to the next),
       * index-aligned with `points`. The closing segment of a closed
       * polyline is bulges[points.length - 1]; the last entry is unused
       * when open. Absent or 0 = straight segment. Stored as vertices +
       * bulges (never pre-tessellated): the arc survives save/reload and
       * is tessellated only for display, picking and surgery.
       */
      bulges?: number[];
      /**
       * Constant width (DXF group 43) in drawing units, applying to every
       * segment unless a per-vertex width overrides it.
       */
      width?: number;
      /**
       * Per-vertex start width (DXF group 40) of the segment starting at
       * vertex i, index-aligned with `points`. The last entry is unused
       * when open.
       */
      startWidths?: number[];
      /**
       * Per-vertex end width (DXF group 41) of the segment starting at
       * vertex i, index-aligned with `points`. The last entry is unused
       * when open.
       */
      endWidths?: number[];
      /** Present when this polyline is the boundary of a hatch / solid fill. */
      hatch?: DxfHatch;
      /**
       * Present when this polyline is a stand-in for something the file carries
       * but we cannot draw — today a proxy entity, which is how an AEC wall,
       * door or window arrives. Drawn as a frame with its class name, so a
       * placeholder can never be mistaken for drawn geometry.
       */
      placeholder?: { kind: "proxy"; cls: string };
      /**
       * True SPLINE / ELLIPSE definition behind this tessellated polyline (see native-curves.ts).
       * Only valid while `nativeSig` matches the current points.
       */
      native?: NativeCurve;
      nativeSig?: string;
    })
  | (DxfEntityBase & {
      /**
       * A raster image reference. The pixels are never inside a DXF or DWG: the
       * file carries a path (IMAGEDEF group 1) plus the placement, so the
       * drawing can only render it once the raster itself is supplied.
       */
      type: "IMAGE";
      /** Lower-left corner of the image in world coordinates (group 10). */
      position: DxfPoint;
      /** One pixel step along the image's own X axis in world units (group 11). */
      u: DxfPoint;
      /** One pixel step along the image's own Y axis in world units (group 12). */
      v: DxfPoint;
      /** Image size in pixels (groups 13/23). */
      pixelSize: { w: number; h: number };
      /** Image width and height in world units, derived from u/v and the pixel size. */
      worldW: number;
      worldH: number;
      /** The raster file the drawing points at, as written in the file. */
      file?: string;
      /**
       * Set when the picture is embedded in the drawing itself (an OLE frame)
       * instead of referenced by a path. The bytes stay in the file: the frame
       * carries only the kind of picture and its size, so nothing here can be
       * supplied or resolved from disk.
       */
      embedded?: "wmf" | "emf" | "raster" | "dib" | "unknown";
      /** Size of the embedded picture in bytes, for the drawing's own report. */
      embeddedBytes?: number;
      /**
       * The DWG handle of the OLE frame this picture came from, lower-case hex.
       * The bytes are not on the entity: they live in the embedded-picture
       * registry keyed by document digest and this handle, because a handle is
       * only unique within one drawing.
       */
      handle?: string;
      /** Visible region in world coordinates when the image is clipped. */
      clip?: DxfPoint[];
      /**
       * DXF group 280: whether clipping is on. A file can carry a boundary with
       * clipping switched off, so this is kept as authored, never inferred from
       * the boundary's presence.
       */
      clipOn?: boolean;
      /** DXF group 290: true keeps what is inside the boundary, false outside. */
      clipInside?: boolean;
    })
  | (DxfEntityBase & {
      type: "TEXT";
      position: DxfPoint;
      height: number;
      value: string;
      rotation?: number;
      /** Horizontal anchor of `position`; default left. */
      align?: "left" | "center" | "right";
      /** Vertical anchor of `position`; default baseline. */
      valign?: "top" | "middle" | "bottom" | "baseline";
      /** Text style name (STYLE table). */
      style?: string;
      /** Font file / family from the style or an inline \\f code (e.g. "simplex.shx", "Arial"). */
      font?: string;
      bold?: boolean;
      italic?: boolean;
      /** Width factor (1 = normal). */
      widthFactor?: number;
      /** Oblique angle in degrees (positive leans right). */
      oblique?: number;
      /** DXF group 71 flag 2: mirrored horizontally (reads backwards). */
      backwards?: boolean;
      /** DXF group 71 flag 4: flipped vertically (reads upside down). */
      upsideDown?: boolean;
      /** MTEXT column width (group 41) in drawing units — wrap visual lines to this width like native CAD. */
      wrapWidth?: number;
      /** MTEXT line-spacing factor (group 44, 0.25-4.0; 1 = the default 3-on-5 pitch). */
      lineSpacing?: number;
      /** Express Tools TEXTMASK: draw a background-coloured box behind the text. */
      mask?: boolean;
      /**
       * Inline-formatted runs of an MTEXT (from \C / \c colour and \f bold/italic codes).
       * `value` stays the plain concatenated text; when absent the entity renders as one run.
       */
      runs?: Array<{
        text: string; color?: number; rgb?: number; bold?: boolean; italic?: boolean;
        /** `\H<n>x;` relative height, or `\H<n>;` absolute height in drawing units. */
        heightScale?: number; heightAbs?: number;
        /** `\W<n>;` width factor (n/100). */
        widthFactor?: number;
        /** `\S1^2;` stacked fraction: the two rows and whether a bar separates them. */
        stack?: { num: string; den: string; bar: boolean };
        /** `%%u` toggle in force over this run. */
        underline?: boolean;
        /** `%%o` toggle in force over this run. */
        overline?: boolean;
      }>;
    })
  | (DxfEntityBase & {
      type: "POINT";
      position: DxfPoint;
    })
  | (DxfEntityBase & {
      type: "TABLE";
      /**
       * Top-left corner (insertion point) in world coordinates. Columns run
       * rightward from here along the table's rotation, rows run downward
       * (the table occupies the local rectangle lx in [0, width],
       * ly in [0, height], ly measured down from the top row).
       */
      position: DxfPoint;
      /** Column widths in drawing units, left to right. */
      colWidths: number[];
      /** Row heights in drawing units, top to bottom. */
      rowHeights: number[];
      /** Cell text, [row][col]; a missing entry reads as "". */
      cells: string[][];
      /**
       * Cell text height in drawing units; absent = half the smallest row
       * height. Written to DXF as the table-level group 140.
       */
      textHeight?: number;
      /** Rotation of the table in degrees (counter-clockwise); 0 = axis-aligned. */
      rotation?: number;
      /**
       * First row is a header: drawn bold with a shaded background, and
       * written to DXF as group 281 = 0 (1 = header suppressed).
       * Merged cells are not represented.
       */
      headerRow?: boolean;
    })
  | (DxfEntityBase & {
      type: "DIMENSION";
      /**
       * In-memory link to the dimension's drawn geometry: entities carrying
       * meta.dimId === dimId are written into this dimension's anonymous
       * block (*D<n>) instead of as plain entities, so the file carries a
       * real DIMENSION — not dumb LINE/TEXT geometry. Never written to DXF.
       */
      dimId?: string;
      /** DXF group 70 (& 7): 0 rotated-linear, 1 aligned, 3 diameter, 4 radius, 6 ordinate. */
      dimType: 0 | 1 | 3 | 4 | 6;
      /** Dimension style name (DXF group 3); undefined = Standard. */
      styleName?: string;
      /**
       * Definition point (DXF group 10): dimension-line location for
       * linear/aligned, centre for radius/diameter.
       */
      defPoint: DxfPoint;
      /** Extension-line origins (DXF groups 13/14; linear/aligned only). */
      extOrigin1?: DxfPoint;
      extOrigin2?: DxfPoint;
      /** Point on the measured curve (DXF group 15; radius/diameter only). */
      curvePoint?: DxfPoint;
      /**
       * Leader end (DXF group 13; ordinate only): the point the user picked
       * as the dimension's leader/text position. The axis (X vs Y) is
       * derived from the leader end's dominant offset from the feature
       * point (see ordinateAxis).
       */
      leaderEnd?: DxfPoint;
      /** Measurement text (DXF group 1); readers measure it when omitted. */
      text?: string;
      /** Dimension text midpoint (DXF group 11). */
      textPoint?: DxfPoint;
    })
  | DxfInsert;

/** Attribute definition inside a block (DXF ATTDEF). */
export interface DxfAttDef {
  tag: string;
  prompt: string;
  defaultValue: string;
  position: DxfPoint;
  height: number;
  rotation?: number;
  layer?: string;
  /** DXF group 70 flags, kept individually. */
  invisible?: boolean;
  constant?: boolean;
  verify?: boolean;
  preset?: boolean;
}

/** Attribute value carried by one block reference (DXF ATTRIB). Position is in the host (insert's parent) space. */
export interface DxfAttrib {
  tag: string;
  value: string;
  position: DxfPoint;
  height: number;
  rotation?: number;
  layer?: string;
  invisible?: boolean;
}

/** Block definition: reusable geometry referenced by name from any number of INSERTs. */
export interface DxfBlockDef {
  name: string;
  /** Block base point (BLOCK group 10): maps to the insertion point. */
  base: DxfPoint;
  /** Definition entities in block space. Nested block references stay INSERT entities (not copied). */
  entities: DxfEntity[];
  attdefs: DxfAttDef[];
  description?: string;
}

/**
 * Native block reference. Geometry is NOT copied: it is looked up by `name` in `DxfDocument.blocks` and
 * resolved on demand (see block-refs.ts), so editing a block definition updates every reference.
 */
export type DxfInsert = DxfEntityBase & {
  type: "INSERT";
  name: string;
  position: DxfPoint;
  /** Per-axis scale; undefined = 1. Negative values mirror. */
  scale?: { x: number; y: number; z?: number };
  /** Rotation in degrees (counter-clockwise). */
  rotation?: number;
  /** MINSERT array (>1 means an array of references). */
  columns?: number;
  rows?: number;
  columnSpacing?: number;
  rowSpacing?: number;
  attributes?: DxfAttrib[];
  /**
   * Dynamic-block parameter values on this reference (A9): per-instance
   * overrides of the definition's default parameter values, by parameter
   * id. Absent = the definition's defaults. Persisted in DXF as XDATA
   * (2D-20, app OPENBIMSTUDIO, one `DYN:{id, v}` string per value) and
   * read back by the TS reader, so QSAVE/DXF round-trips. The DWG leg
   * still loses them: the acadrust converter expands INSERTs into their
   * block-body geometry on read-back (probed 2026-11-27, no INSERT and
   * no block table survive), so there is no reference left to carry the
   * values — Rust-side, out of reach.
   */
  dynValues?: Record<string, number | string | boolean>;
};

/** A paper-space viewport showing a window of model space. */
export interface DxfViewport {
  /** Centre on the sheet. */
  center: DxfPoint;
  width: number;
  height: number;
  /** Model-space point shown at the viewport centre. */
  viewCenter: DxfPoint;
  /** Model-space height shown through the viewport. */
  viewHeight: number;
  /** View twist in degrees. */
  twist?: number;
  /**
   * Sheet units per model unit through this viewport (DXF: height / viewHeight).
   * When set it is the viewport's scale (e.g. 1/50); viewer-math prefers it over
   * the derived ratio so a viewport keeps its set scale even while its view is
   * panned. A8: settable via MVIEW / the viewport properties dialog.
   */
  scale?: number;
  /**
   * Viewport zoom lock (DXF VIEWPORT group 90 bit 16384): a locked viewport
   * ignores zoom/pan inside it and its scale/clip cannot be edited. A8.
   */
  locked?: boolean;
  /**
   * Rectangular clip boundary in sheet coordinates: model content outside
   * this rect is not painted through the viewport. A8 (rectangular only;
   * non-rectangular clip is a follow-up).
   */
  clip?: { minX: number; minY: number; maxX: number; maxY: number };
  /**
   * 2D-25: no viewport border is drawn for this viewport. Set only on
   * the synthetic full-page viewport a Model vector plot builds
   * (modelVectorLayout): the viewport is a pipeline artifact, not a
   * sheet viewport, and a Model plot in native CAD carries no border.
   * In-memory only — the DXF writer/reader carry viewports by group
   * codes and never see this field.
   */
  hideBorder?: boolean;
  /**
   * Layer names frozen in this viewport only (AutoCAD VPLAYER /
   * per-viewport freeze, 2D-6). Entities on these layers are hidden
   * through this viewport but stay visible in every other viewport and in
   * model space. DXF: VIEWPORT group 331, one per frozen layer (a
   * soft-pointer handle to the LAYER object); the writer emits only names
   * that resolve to a layer handle, the reader keeps only names it knows.
   */
  frozenLayers?: string[];
}

/** Plot area choices for a page setup / layout (DXF AcDbPlotSettings group 74). */
export type PlotArea = "display" | "extents" | "window" | "layout";

/**
 * A named page setup (A8): paper size, orientation, plot scale and plot area,
 * stored per drawing (DxfDocument.pageSetups) and persisted with the drawing
 * session. Layouts reference a setup by name (DxfLayout.pageSetup); the DXF
 * writer stamps the resolved values onto the layout's LAYOUT object.
 */
export interface DxfPageSetup {
  name: string;
  /** Paper name, e.g. "A3" (see PAPER_MM in viewer-math). */
  paper: string;
  /** "landscape" | "portrait". */
  orient: "landscape" | "portrait";
  /**
   * Plot scale as sheet units per model unit (1/50 = 0.02), or "fit" to fit
   * the plot area onto the paper. Written to the LAYOUT object as the custom
   * scale numerator/denominator (groups 142/143); "fit" writes 1/1 there —
   * the fit choice itself lives in the setup, not in the DXF.
   */
  scale: number | "fit";
  /** Which part of the drawing is plotted. */
  area: PlotArea;
  /**
   * Window rectangle (sheet coordinates for a layout plot, model coordinates
   * for a model plot) used when area is "window".
   */
  window?: { minX: number; minY: number; maxX: number; maxY: number };
}

export interface DxfLayout {
  name: string;
  entities: DxfEntity[];
  viewports: DxfViewport[];
  /**
   * Name of the page setup applied to this layout (DxfDocument.pageSetups).
   * The DXF writer carries it as the LAYOUT object's AcDbPlotSettings
   * group-1 name; the reader recovers it from there.
   */
  pageSetup?: string;
  /**
   * Paper size name for this layout's sheet (e.g. "A3"). New layouts are A3;
   * a named setup or an imported file can change it.
   */
  paper?: string;
  /**
   * Effective plot scale for this layout (sheet per model unit, or "fit").
   * Resolved from the named setup when one is applied, else from the file's
   * LAYOUT object on import.
   */
  plotScale?: number | "fit";
  /** Effective plot area for this layout (see PlotArea). */
  plotArea?: PlotArea;
}

/** An external reference declared by a drawing (DXF block flag 4 = xref, 8 = overlay; path in group 1). */
export interface DxfXrefDecl { name: string; path: string; kind: "attach" | "overlay" }

export type DxfUnits = "unitless" | "mm" | "cm" | "m" | "in" | "ft";

/** A STYLE-table record (text style) as read from the file. */
export interface DxfTextStyle {
  /** Primary font: SHX file name ("txt.shx") or TrueType family ("Arial"). */
  font?: string;
  /** Big-font file name for the extended character set (DXF group 4). */
  bigFont?: string;
  /** Fixed height (DXF group 40); 0/undefined = height set per entity. */
  height?: number;
  /** Width factor (DXF group 41). */
  width?: number;
  /** Oblique angle in degrees (DXF group 50). */
  oblique?: number;
  bold?: boolean;
  italic?: boolean;
  /** DXF group 71 flag 2: drawn backwards. */
  backwards?: boolean;
  /** DXF group 71 flag 4: drawn upside down. */
  upsideDown?: boolean;
}

/** A DIMSTYLE-table record (dimension style) as read from the file — the values needed to draw dimensions natively. */
/** Arrowhead form a DIMSTYLE carries (DIMBLK). "none" draws no arrowheads. */
export type DxfArrowType = "tick" | "arrow" | "dot" | "open" | "closed-blank" | "none";

export interface DxfDimStyle {
  /** DIMSCALE (group 40) — overall scale applied to every size. */
  scale?: number;
  /** DIMTXT (group 140) — dimension text height. */
  textHeight?: number;
  /** DIMASZ (group 41) — arrowhead size. */
  arrowSize?: number;
  /** DIMEXO (group 42) — extension-line offset from the measured origin. */
  extOffset?: number;
  /** DIMEXE (group 44) — extension past the dimension line. */
  extExtend?: number;
  /** DIMGAP (group 147) — gap around the dimension text. */
  textGap?: number;
  /** DIMDEC (group 271) — decimal places of the measurement text. */
  decimals?: number;
  /** DIMPOST (group 3) — suffix / prefix for the measurement ("<>" is the measurement). */
  postFix?: string;
  /** DIMLFAC (group 144) — linear measurement scale factor. DIMALTF owns group 143; see dxf-dimstyle-alternate.ts. */
  linearFactor?: number;
  /**
   * DIMBLK arrowhead form. Written as the handle of an arrowhead block in the
   * BLOCKS section (group 342, the modern form AutoCAD reads) plus the block
   * name in group 5 for older readers. Absent = the historical tick.
   */
  arrowType?: DxfArrowType;
  /** DIMBLK1 — first end's form (group 343 handle, group 6 name). */
  arrowType1?: DxfArrowType;
  /** DIMBLK2 — second end's form (group 344 handle, group 7 name). */
  arrowType2?: DxfArrowType;
  /** DIMSAH (group 173) — draw the ends with DIMBLK1/DIMBLK2 instead of DIMBLK. */
  arrowSeparate?: boolean;
}

export interface DxfDocument {
  /**
   * SHA-256 of the bytes this document was parsed from, when it carries
   * embedded pictures. The picture registry is keyed by it, so a drawing
   * reopened against a different file of the same name gets nothing rather than
   * the wrong pictures.
   */
  sourceDigest?: string;
  /**
   * Lower-case hex handles of embedded frames the picture budget left out of
   * this parse. The frame is still in the drawing; only its bytes were not
   * copied, and the Images panel says so instead of calling it missing.
   */
  embeddedPicturesSkipped?: string[];
  layers: DxfLayer[];
  entities: DxfEntity[];
  /** Drawing extents (model space), computed from the entities. */
  extents?: { min: DxfPoint; max: DxfPoint };
  /** External references this drawing declares (XREF block records), nested ones included. */
  xrefs?: DxfXrefDecl[];
  /** Drawing units as declared by the file ($INSUNITS). */
  units?: DxfUnits;
  sourceFormat?: "dxf" | "dwg" | "cad-engine" | "unknown";
  /** Paper-space layouts (sheets). */
  layouts?: DxfLayout[];
  /**
   * Why the drawing's block references were kept or expanded: the mapper's
   * estimate of the display entities expansion would have produced, the limit it
   * was measured against, and what it decided. Absent when the caller asked for
   * one behaviour explicitly.
   */
  blockExpansion?: { estimate: number; limit: number; kept: boolean; references?: number };
  /**
   * Named page setups for this drawing (A8), keyed by setup name. A layout
   * references one by name (DxfLayout.pageSetup). Persisted with the drawing
   * session; the DXF file itself carries only the resolved values on each
   * layout's LAYOUT object (the setup name in AcDbPlotSettings group 1).
   */
  pageSetups?: Record<string, DxfPageSetup>;
  /** Linetype name (upper case) -> dash pattern in drawing units (+dash, -gap, 0 dot). */
  linetypes?: Record<string, number[]>;
  /** Global linetype scale ($LTSCALE). */
  ltscale?: number;
  /** Insertion base point ($INSBASE): the point other drawings use when they insert this one. */
  basePoint?: DxfPoint;
  /** STYLE table (text styles) by upper-case name, as read from the file. */
  textStyles?: Record<string, DxfTextStyle>;
  /** DIMSTYLE table names, as read from the file. */
  dimStyles?: string[];
  /** DIMSTYLE table by upper-case name, with the values needed for native dimension drawing. */
  dimStyleTable?: Record<string, DxfDimStyle>;
  /** Model-space view stored in the file (active viewport / $VIEWCTR): what the native app shows on open. */
  savedView?: { cx: number; cy: number; height: number; twist?: number };
  /**
   * The drawing's own UCS (named, possibly rotated/offset): what the native app
   * shows in the UCS icon and uses for typed coordinates. Geometry stays in WCS.
   */
  ucs?: DxfUcs;
  /** Named views stored in the file (VIEW table), in file order. */
  namedViews?: DxfNamedView[];
  /**
   * The sheet the drawing was last saved on ($CLAYOUT): the layout tab the native
   * app reopens on. Absent means the file says nothing, and Model is the answer.
   */
  activeLayout?: string;
  /** Entity types that were present but not drawn, with counts. */
  skipped?: Record<string, number>;
  /** Stand-in frames drawn for objects the file carries but we cannot draw, by class name. */
  placeholders?: Record<string, number>;
  /**
   * Entity types the reader modelled as plain geometry instead of as themselves,
   * with counts: a MLEADER becomes open polylines plus text, so it draws but a DXF
   * save cannot carry the entity back. The save warning names these (#872).
   */
  flattened?: Record<string, number>;
  /**
   * Block table (name -> definition). Present only when the document was read with native blocks, in
   * which case block references are INSERT entities in `entities`/layouts instead of expanded copies.
   */
  blocks?: Record<string, DxfBlockDef>;
  /** Recorded geometric constraints (Phase 4c): model-space entity positions + geometry fingerprints. */
  constraints?: Array<{ kind: string; refs: number[]; fp: string[]; value?: number }>;
}

/** A coordinate system stored in the drawing. Angles follow the file's own convention. */
export interface DxfUcs {
  name?: string;
  origin: { x: number; y: number; z?: number };
  xAxis: { x: number; y: number; z?: number };
  yAxis: { x: number; y: number; z?: number };
}

/** A named view from the drawing's VIEW table: where it looks and how much it shows. */
export interface DxfNamedView {
  name: string;
  center: { x: number; y: number; z?: number };
  height: number;
  width?: number;
  /** View twist in degrees, as the native app reports it. */
  twist?: number;
}
