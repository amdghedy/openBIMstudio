/**
 * BIM sheet → CAD drawing (Batch 8 Wave 2, audit 71): the full sheet
 * composition — border, titleblock, viewport scene geometry +
 * annotation clipped to each viewport frame, viewport titles/scale
 * bars, schedule placements, sheet-list tables, revision table,
 * revision clouds, sheet notes, north arrow, placeholder watermark —
 * as paper-space DXF/DWG at true paper size in millimetres, one
 * layout per sheet, from the shared sheet-render-core geometry the
 * live panel, SVG composer and PDF already draw from.
 *
 * Honest shape of the output (stated in the dialog and docs):
 *   - viewport content is placed paper-space geometry, NOT live CAD
 *     VIEWPORT entities into model space; model space is empty. The
 *     sheet plots exactly as composed, at 1:1 paper mm.
 *   - the titleblock, each viewport title/scale bar and the north
 *     arrow are real BLOCK definitions with INSERTs; titleblock field
 *     values ride as ATTRIBs on the insert. In DWG the converter
 *     expands inserts to their geometry on read-back (sheet names are
 *     not kept in DWG either) — the DXF keeps blocks and layout names.
 *   - no xrefs are written: nothing in a BIM sheet is an external
 *     reference, so none is faked. Linked-model geometry exports as
 *     the geometry the view drew, on its category layers.
 *   - dimension/tag annotation is geometry + TEXT (the scene carries
 *     no dimension definition points, so no DIMENSION entity is
 *     invented); raster images/logos cannot embed and are reported,
 *     with the logo name printed in its box like the PDF does.
 *
 * Pure builder: the feature layer prepares scenes/rows/tables from
 * the live stores; this module turns prepared input into a
 * DxfDocument. Node tests build sheets directly and parse the DXF.
 */
import type {
  SheetDef, SheetViewport, TitleblockDef,
} from "../projects/types";
import type {
  DxfBlockDef, DxfDocument, DxfEntity, DxfLayer, DxfPoint,
} from "../drawings/dxf-types";
import type { Scene2D, SceneEntity } from "../views/scene";
import type { ViewportTransform } from "../views/sheet-layout";
import {
  MISSING_VIEWPORT_STYLE, SHEET_BAR_INSET_MM, sheetCaptionLayout,
  sheetRenderLayout, titleblockFieldPitch,
} from "../sheets/sheet-render-core";
import {
  SCALE_BAR_HEIGHT_MM, SCALE_BAR_LABEL_GAP_MM, northArrowGeometry,
  scaleBarLayout, sheetIdentityText, type TitleblockRow,
} from "../sheets/sheet-furniture";
import {
  resolveCadLayer, sanitizeCadLayerName, type CadLayerMappingDef,
} from "./cad-layer-mapping";
import {
  hexToRgb, sceneToCadEntities, type SceneCadTransform,
} from "./view-to-cad";
import type { UserFillPattern } from "../fill-patterns/types";

export interface SheetCadViewportInput {
  vp: SheetViewport;
  viewName: string;
  /** Scene incl. annotation layer; null when the view is missing. */
  scene: Scene2D | null;
  /** Viewport transform for the scene (computeViewportTransform). */
  transform: ViewportTransform | null;
  /** Caption text (viewTitleText) or null for title style "none". */
  caption: string | null;
  showScaleBar: boolean;
  borderStyle: "solid" | "dashed" | "none";
  /** Schedule/legend placement: uncategorised ink layers as Schedule. */
  isSchedule?: boolean;
  /** Message for a missing/empty viewport box, when scene is null/empty. */
  missingText?: string | null;
}

export interface SheetCadRevisionTableInput {
  x: number; y: number; width: number; rowHeight: number;
  columns: Array<{ x: number; width: number; label: string; key: string }>;
  rows: Array<Record<string, string>>;
}

export interface SheetCadSheetListInput {
  x: number; y: number; width: number;
  lines: Array<{
    kind: "title" | "header" | "group" | "row";
    y: number; height: number; text?: string;
    cells: Array<{ x: number; width: number; text: string }>;
  }>;
}

export interface SheetCadCloudInput {
  polyline: Array<[number, number]>;
  triangle: Array<[number, number]>;
  center: [number, number];
  label: string;
}

export interface SheetCadInput {
  sheet: SheetDef;
  titleblock?: TitleblockDef;
  /** Bound titleblock field rows (titleblockRows). */
  titleblockRows: TitleblockRow[];
  viewports: SheetCadViewportInput[];
  revisionTable?: SheetCadRevisionTableInput | null;
  sheetLists?: SheetCadSheetListInput[];
  clouds?: SheetCadCloudInput[];
  /** Sheet notes (kind "note" annotations), top-down mm. */
  notes?: Array<{ text: string; x: number; y: number }>;
  /** Sheet-list annotations whose definition is missing (honest text). */
  missingSheetLists?: Array<{ text: string; x: number; y: number }>;
  trueNorthAngle?: number;
}

export interface SheetCadOptions {
  mapping: CadLayerMappingDef;
  layerPrefix?: string;
  userPatterns?: readonly UserFillPattern[];
  categoryOf?: (e: SceneEntity, band: keyof Scene2D["layers"]) => string | null;
}

export interface SheetCadStats {
  sheets: number;
  entities: number;
  byLayer: Record<string, number>;
  unmapped: string[];
  hatchUnknown: string[];
  hatchApproximated: string[];
  clipped: number;
  skipped: Record<string, number>;
  /** Raster images in viewport scenes that DXF geometry cannot carry. */
  imagesNotCarried: number;
  /** Titleblock logos printed by name (raster cannot embed). */
  logosByName: string[];
  missingViewports: string[];
  blocks: string[];
}

const round = (v: number) => Math.round(v * 1e4) / 1e4;
const INK = 0x0f172a;
const MUTED = 0x475569;

function layoutName(sheet: SheetDef, used: Set<string>): string {
  let base = `${sheet.number} - ${sheet.name}`
    .replace(/[<>/\\":;?*|=`,]/g, "-").replace(/\s+/g, " ").trim()
    .slice(0, 255) || "Sheet";
  let name = base, i = 2;
  while (used.has(name.toLowerCase())) name = `${base} (${i++})`;
  used.add(name.toLowerCase());
  return name;
}

function blockName(raw: string, used: Set<string>): string {
  let base = raw.toUpperCase().replace(/[^A-Z0-9_$-]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 60) || "OBS-BLOCK";
  let name = base, i = 2;
  while (used.has(name)) name = `${base}-${i++}`;
  used.add(name);
  return name;
}

function attribTag(label: string, used: Set<string>): string {
  let base = label.toUpperCase().replace(/[^A-Z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "").slice(0, 30) || "FIELD";
  let tag = base, i = 2;
  while (used.has(tag)) tag = `${base}_${i++}`;
  used.add(tag);
  return tag;
}

/** Scene→paper affine for one viewport (see header for the maths). */
export function viewportSceneTransform(
  sheetH: number, tf: ViewportTransform,
): SceneCadTransform {
  const s = 1000 / Math.max(1, tf.scaleDenom); // paper mm per scene metre
  const cx = tf.viewBox.x + tf.viewBox.w / 2; // scene centre x (m)
  const cz = -(tf.viewBox.y + tf.viewBox.h / 2); // scene centre z (m)
  const rad = (tf.rotation * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  // Pre-rotation top-down offset: dx=(x−cx)s, dy=−(z−cz)s. Rotate
  // clockwise (SVG sense) about the viewport centre, then flip y
  // into DXF bottom-up paper space.
  //   rx = centerX + dx·cos − dy·sin
  //   ry = centerY + dx·sin + dy·cos   (top-down)
  //   DXF = (rx, sheetH − ry)
  return {
    a: s * cos, b: s * sin,
    c: -s * sin, d: s * cos,
    e: tf.centerX - s * (cx * cos + cz * sin),
    f: sheetH - tf.centerY + s * (cx * sin - cz * cos),
  };
}

interface SheetBuilder {
  entities: DxfEntity[];
  blocks: Record<string, DxfBlockDef>;
  layers: Map<string, DxfLayer>;
  linetypes: Record<string, number[]>;
  stats: SheetCadStats;
  layer(key: string): string;
  td(x: number, y: number): DxfPoint;
  text(
    key: string, x: number, yTopDown: number, heightMm: number,
    value: string, o?: {
      align?: "left" | "center" | "right"; bold?: boolean;
      rgb?: number; rotation?: number; into?: DxfEntity[];
    },
  ): void;
  rect(
    key: string, x: number, yTopDown: number, w: number, h: number,
    o?: {
      rgb?: number; lineweight?: number; lineType?: string;
      fillRgb?: number; into?: DxfEntity[];
    },
  ): void;
  line(
    key: string, x1: number, y1: number, x2: number, y2: number,
    o?: { rgb?: number; lineweight?: number; into?: DxfEntity[] },
  ): void;
}

function makeBuilder(
  input: SheetCadInput, opts: SheetCadOptions,
  sheetW: number, sheetH: number,
  shared: {
    blocks: Record<string, DxfBlockDef>;
    usedBlockNames: Set<string>;
    layers: Map<string, DxfLayer>;
    linetypes: Record<string, number[]>;
    stats: SheetCadStats;
  },
): SheetBuilder {
  const prefix = opts.layerPrefix ?? "";
  const entities: DxfEntity[] = [];
  const layer = (key: string): string => {
    const res = resolveCadLayer(opts.mapping, key);
    if (res.unmapped) {
      if (!shared.stats.unmapped.includes(key)) shared.stats.unmapped.push(key);
    }
    const name = sanitizeCadLayerName(prefix + res.entry.layer);
    if (!shared.layers.has(name)) {
      shared.layers.set(name, {
        name, color: res.entry.color,
        ...(res.entry.lineweight !== undefined
          ? { lineweight: res.entry.lineweight } : {}),
        ...(res.entry.lineType ? { lineType: res.entry.lineType } : {}),
        ...(res.entry.plot === false ? { plot: false } : {}),
      });
      if (res.entry.lineType && !shared.linetypes[res.entry.lineType]) {
        shared.linetypes[res.entry.lineType] = [6, -3];
      }
    }
    shared.stats.byLayer[name] = (shared.stats.byLayer[name] ?? 0) + 1;
    return name;
  };
  const td = (x: number, y: number): DxfPoint => ({
    x: round(x), y: round(sheetH - y), z: 0,
  });
  void sheetW;
  return {
    entities,
    blocks: shared.blocks,
    layers: shared.layers,
    linetypes: shared.linetypes,
    stats: shared.stats,
    layer, td,
    text(key, x, yTopDown, heightMm, value, o = {}) {
      if (!value) return;
      (o.into ?? entities).push({
        type: "TEXT", layer: layer(key),
        position: td(x, yTopDown), height: heightMm, value,
        align: o.align ?? "left",
        ...(o.bold ? { bold: true } : {}),
        rgb: o.rgb ?? INK,
        ...(o.rotation ? { rotation: o.rotation } : {}),
      });
    },
    rect(key, x, yTopDown, w, h, o = {}) {
      const pts = [
        td(x, yTopDown + h), td(x + w, yTopDown + h),
        td(x + w, yTopDown), td(x, yTopDown),
      ];
      (o.into ?? entities).push({
        type: "LWPOLYLINE", layer: layer(key), points: pts, closed: true,
        rgb: o.rgb ?? INK,
        lineweight: o.lineweight ?? 0.25,
        ...(o.lineType ? { lineType: o.lineType } : {}),
        ...(o.fillRgb !== undefined
          ? { hatch: { solid: true, loops: [pts] } } : {}),
      });
      if (o.fillRgb !== undefined) {
        // Fill colour rides its own solid hatch so the outline keeps
        // its ink (a hatch entity takes the polyline's colour).
        const fillPts = pts.map((p) => ({ ...p }));
        (o.into ?? entities).push({
          type: "LWPOLYLINE", layer: layer(key), points: fillPts,
          closed: true, rgb: o.fillRgb, lineweight: 0.05,
          hatch: { solid: true, loops: [fillPts] },
        });
      }
    },
    line(key, x1, y1, x2, y2, o = {}) {
      (o.into ?? entities).push({
        type: "LINE", layer: layer(key),
        start: td(x1, y1), end: td(x2, y2),
        rgb: o.rgb ?? INK, lineweight: o.lineweight ?? 0.25,
      });
    },
  };
}

/** North-arrow block, drawn pointing +Y (sheet up), base at centre. */
function northArrowBlock(
  b: SheetBuilder, r: number, used: Set<string>,
): string {
  const existing = Object.keys(b.blocks).find((n) => n === "OBS-NORTH-ARROW");
  if (existing) return existing;
  const name = blockName("OBS-NORTH-ARROW", used);
  const layerName = b.layer("NorthArrow");
  const g = northArrowGeometry(r, 0);
  // Geometry points are top-down centred; block space is DXF y-up.
  const P = (p: [number, number]): DxfPoint => ({
    x: round(p[0]), y: round(-p[1]), z: 0,
  });
  const needle: DxfPoint[] = [P(g.needleTip), P(g.needleLeft), P(g.southTip)];
  const entities: DxfEntity[] = [
    { type: "CIRCLE", layer: layerName, center: { x: 0, y: 0, z: 0 }, radius: r, rgb: INK, lineweight: 0.35 },
    {
      type: "LWPOLYLINE", layer: layerName, points: needle, closed: true,
      rgb: INK, lineweight: 0.25, hatch: { solid: true, loops: [needle] },
    },
    { type: "LINE", layer: layerName, start: P(g.needleTip), end: P(g.needleRight), rgb: INK, lineweight: 0.25 },
    { type: "LINE", layer: layerName, start: P(g.needleRight), end: P(g.southTip), rgb: INK, lineweight: 0.25 },
    {
      type: "TEXT", layer: layerName,
      position: { x: round(g.labelPos[0]), y: round(-g.labelPos[1] - 1.8), z: 0 },
      height: 5, value: "N", align: "center", bold: true, rgb: INK,
    },
  ];
  b.blocks[name] = {
    name, base: { x: 0, y: 0, z: 0 }, entities, attdefs: [],
    description: "OpenBIMStudio north arrow (insert rotation = -true north angle)",
  };
  b.stats.blocks.push(name);
  return name;
}

function buildSheet(
  input: SheetCadInput, opts: SheetCadOptions,
  shared: Parameters<typeof makeBuilder>[4],
): { name: string; entities: DxfEntity[]; paper: string } {
  const { sheet } = input;
  const layout = sheetRenderLayout(
    sheet, input.titleblock, { trueNorthAngle: input.trueNorthAngle ?? 0 },
  );
  const { sheetW, sheetH } = layout;
  const b = makeBuilder(input, opts, sheetW, sheetH, shared);
  const usedBlockNames = shared.usedBlockNames;

  // Border.
  b.rect("SheetBorder", layout.border.x, layout.border.y,
    layout.border.width, layout.border.height, { lineweight: 0.5 });

  // Viewports: scene geometry clipped to the frame, frame, title block.
  for (const v of input.viewports) {
    const { vp } = v;
    if (!v.scene || !v.transform || v.missingText) {
      b.rect("ViewportFrame", vp.x, vp.y, vp.width, vp.height, {
        rgb: hexToRgb(MISSING_VIEWPORT_STYLE.stroke) ?? 0xef4444,
        lineweight: 0.25, lineType: "DASHED",
        fillRgb: hexToRgb(MISSING_VIEWPORT_STYLE.fill) ?? 0xfee2e2,
      });
      if (!b.linetypes.DASHED) b.linetypes.DASHED = [3, -2];
      b.text("ViewportTitle", vp.x + vp.width / 2, vp.y + vp.height / 2 + 1.4,
        4, v.missingText ?? `View missing: ${vp.viewId}`,
        { align: "center", rgb: hexToRgb(MISSING_VIEWPORT_STYLE.textFill) ?? 0x991b1b });
      b.stats.missingViewports.push(`${sheet.number}: ${v.viewName || vp.viewId}`);
    } else {
      const tf = viewportSceneTransform(sheetH, v.transform);
      const result = sceneToCadEntities(v.scene, tf, {
        mapping: opts.mapping,
        layerPrefix: opts.layerPrefix,
        userPatterns: opts.userPatterns,
        categoryOf: (e, band) => {
          const key = opts.categoryOf?.(e, band) ?? null;
          return key ?? (v.isSchedule ? "Schedule" : null);
        },
        paperMm: 1,
        viewScale: v.transform.scaleDenom,
        clip: {
          minX: vp.x, maxX: vp.x + vp.width,
          minY: sheetH - (vp.y + vp.height), maxY: sheetH - vp.y,
        },
      });
      b.entities.push(...result.entities);
      for (const l of result.layers) {
        if (!b.layers.has(l.name)) b.layers.set(l.name, l);
      }
      Object.assign(b.linetypes, result.linetypes);
      for (const [name, n] of Object.entries(result.stats.byLayer)) {
        b.stats.byLayer[name] = (b.stats.byLayer[name] ?? 0) + n;
      }
      for (const k of result.stats.unmapped) {
        if (!b.stats.unmapped.includes(k)) b.stats.unmapped.push(k);
      }
      for (const k of result.stats.hatchUnknown) {
        if (!b.stats.hatchUnknown.includes(k)) b.stats.hatchUnknown.push(k);
      }
      for (const k of result.stats.hatchApproximated) {
        if (!b.stats.hatchApproximated.includes(k)) b.stats.hatchApproximated.push(k);
      }
      b.stats.clipped += result.stats.clipped;
      for (const [k, n] of Object.entries(result.stats.skipped)) {
        b.stats.skipped[k] = (b.stats.skipped[k] ?? 0) + n;
        if (k === "image") b.stats.imagesNotCarried += n;
      }
      if (v.borderStyle !== "none") {
        b.rect("ViewportFrame", vp.x, vp.y, vp.width, vp.height, {
          rgb: 0x334155, lineweight: 0.18,
          ...(v.borderStyle === "dashed" ? { lineType: "DASHED" } : {}),
        });
        if (v.borderStyle === "dashed" && !b.linetypes.DASHED) {
          b.linetypes.DASHED = [3, -2];
        }
      }
    }

    // Viewport title + scale bar as a block (caption stays horizontal
    // however the content is rotated, like every other surface).
    const caption = sheetCaptionLayout(vp, layout);
    const bar = !v.isSchedule && v.showScaleBar && v.transform
      ? scaleBarLayout(v.transform.scaleDenom) : null;
    const showBar = !!bar
      && vp.width >= bar.barLengthMm + SHEET_BAR_INSET_MM
      && caption.barBaselineY < layout.drawingBottom;
    if (v.caption || showBar) {
      const name = blockName(
        `OBS-VPT-${sheet.number}-${vp.detailNumber ?? vp.id.slice(0, 8)}`,
        usedBlockNames,
      );
      const origin = b.td(vp.x, caption.titleY);
      const blockEntities: DxfEntity[] = [];
      const into = blockEntities;
      // Block space = sheet DXF coords relative to the insert origin.
      const rel = (ents: DxfEntity[]): DxfEntity[] => ents.map((e) => {
        const shift = (p: DxfPoint): DxfPoint => ({
          x: round(p.x - origin.x), y: round(p.y - origin.y), z: 0,
        });
        switch (e.type) {
          case "TEXT": return { ...e, position: shift(e.position) };
          case "LINE": return { ...e, start: shift(e.start), end: shift(e.end) };
          case "LWPOLYLINE": return {
            ...e, points: e.points.map(shift),
            ...(e.hatch ? { hatch: { ...e.hatch, loops: e.hatch.loops.map((l) => l.map(shift)) } } : {}),
          };
          default: return e;
        }
      });
      const tmp: DxfEntity[] = [];
      if (v.caption) {
        b.text("ViewportTitle", vp.x, caption.titleY, 2.6, v.caption,
          { bold: true, rgb: 0x334155, into: tmp });
      }
      if (showBar && bar) {
        const barX = vp.x + SHEET_BAR_INSET_MM;
        const barTopY = caption.barBaselineY - SCALE_BAR_HEIGHT_MM;
        for (let i = 0; i < bar.segments; i++) {
          b.rect("ViewportTitle",
            barX + i * bar.segmentMm, barTopY,
            bar.segmentMm, SCALE_BAR_HEIGHT_MM,
            {
              lineweight: 0.13,
              ...(bar.filled[i] ? { fillRgb: INK } : {}),
              into: tmp,
            });
        }
        for (const l of bar.labels) {
          b.text("ViewportTitle",
            barX + l.offsetMm,
            caption.barBaselineY + SCALE_BAR_LABEL_GAP_MM + 1.6,
            1.6, l.text,
            { align: l.offsetMm > 0 ? "center" : "left", into: tmp });
        }
      }
      into.push(...rel(tmp));
      b.blocks[name] = {
        name, base: { x: 0, y: 0, z: 0 }, entities: blockEntities,
        attdefs: [],
        description: `Viewport title for ${v.viewName}`,
      };
      b.stats.blocks.push(name);
      b.entities.push({
        type: "INSERT", layer: b.layer("ViewportTitle"),
        name, position: origin,
      });
    }
  }

  // Sheet-list tables (live rows prepared by the caller).
  for (const table of input.sheetLists ?? []) {
    for (const line of table.lines) {
      if (line.kind === "title") {
        b.text("SheetList", table.x, line.y + line.height - 1.8, 5,
          line.text ?? "", { bold: true });
        continue;
      }
      b.rect("SheetList", table.x, line.y, table.width, line.height, {
        rgb: 0xccd4e0, lineweight: 0.13,
        fillRgb: line.kind === "header" ? 0xe3e8f0
          : line.kind === "group" ? 0xf2f4f8 : 0xffffff,
      });
      if (line.kind === "group") {
        b.text("SheetList", table.x + 2, line.y + line.height - 1.8, 3.2,
          line.text ?? "", { bold: true, rgb: 0x334155 });
        continue;
      }
      for (const cell of line.cells) {
        if (!cell.text) continue;
        b.text("SheetList", cell.x + 2, line.y + line.height - 1.8, 3.1,
          cell.text, { bold: line.kind === "header" });
      }
    }
  }
  for (const m of input.missingSheetLists ?? []) {
    b.text("SheetList", m.x, m.y, 3.2, m.text, { rgb: 0x991b1b });
  }

  // Sheet-bound revision clouds + deltas.
  for (const cloud of input.clouds ?? []) {
    const pts = cloud.polyline.map(([x, y]) => b.td(x, y));
    if (pts.length > 1) {
      b.entities.push({
        type: "LWPOLYLINE", layer: b.layer("RevisionClouds"),
        points: pts, closed: false, rgb: 0xef4444, lineweight: 0.35,
      });
    }
    const tri = cloud.triangle.map(([x, y]) => b.td(x, y));
    if (tri.length === 3) {
      b.entities.push({
        type: "LWPOLYLINE", layer: b.layer("RevisionClouds"),
        points: tri, closed: true, rgb: 0xef4444, lineweight: 0.35,
        hatch: { solid: true, loops: [tri] },
      });
      b.text("RevisionClouds", cloud.center[0], cloud.center[1] + 1.05, 3,
        cloud.label, { align: "center", rgb: 0xef4444 });
    }
  }

  // Sheet notes.
  for (const note of input.notes ?? []) {
    if (note.text) b.text("SheetNotes", note.x, note.y, 3.2, note.text);
  }

  // Titleblock as a block: geometry + field labels in the definition,
  // identity + field values as ATTRIBs on the insert.
  {
    const geo = layout.titleblock;
    const name = blockName(`OBS-TB-${sheet.number}`, usedBlockNames);
    const origin = b.td(geo.rect.x, geo.rect.y + geo.rect.height);
    const tmp: DxfEntity[] = [];
    b.rect("Titleblock", geo.rect.x, geo.rect.y,
      geo.rect.width, geo.rect.height,
      { lineweight: 0.35, fillRgb: 0xf8fafc, into: tmp });
    const tb = input.titleblock;
    if (tb?.logoName || tb?.logoDataUrl) {
      b.rect("Titleblock", geo.logo.x, geo.logo.y,
        geo.logo.width, geo.logo.height,
        { rgb: 0x94a3b8, lineweight: 0.13, into: tmp });
      b.text("Titleblock", geo.logo.x + 1, geo.logo.y + 6, 2.2,
        tb.logoName ?? "Logo", { rgb: MUTED, into: tmp });
      b.stats.logosByName.push(`${sheet.number}: ${tb.logoName ?? "logo image"}`);
    }
    b.text("Titleblock", geo.identity.x, geo.identity.y + 6, 2.2,
      "Open BIM Studio · Production Sheet", { rgb: 0x8a94a6, into: tmp });

    const { perCol, pitch } = titleblockFieldPitch(geo, input.titleblockRows.length);
    const usedTags = new Set<string>();
    const attdefs: DxfBlockDef["attdefs"] = [];
    const attributes: NonNullable<Extract<DxfEntity, { type: "INSERT" }>["attributes"]> = [];
    const addAttrib = (
      label: string, value: string,
      x: number, yTopDown: number, height: number, bold = false,
    ) => {
      const tag = attribTag(label, usedTags);
      const pos = b.td(x, yTopDown);
      const relPos = { x: round(pos.x - origin.x), y: round(pos.y - origin.y), z: 0 };
      attdefs.push({
        tag, prompt: label, defaultValue: value,
        position: relPos, height, layer: b.layer("Titleblock"),
      });
      attributes.push({
        tag, value, position: pos, height,
        layer: b.layer("Titleblock"),
      });
      void bold;
    };
    addAttrib("Sheet identity", sheetIdentityText(sheet),
      geo.identity.x, geo.identity.y, 4.2, true);
    input.titleblockRows.forEach((row, i) => {
      const col = Math.floor(i / perCol);
      const r = i % perCol;
      const x = geo.fields.x + col * geo.fields.columnWidth;
      const y = geo.fields.y + r * pitch;
      b.text("Titleblock", x, y, 2.2, `${row.label}:`,
        { bold: true, rgb: 0x4b5563, into: tmp });
      addAttrib(row.label, row.value, x + 17, y, 2.2);
    });

    const rel = (ents: DxfEntity[]): DxfEntity[] => ents.map((e) => {
      const shift = (p: DxfPoint): DxfPoint => ({
        x: round(p.x - origin.x), y: round(p.y - origin.y), z: 0,
      });
      switch (e.type) {
        case "TEXT": return { ...e, position: shift(e.position) };
        case "LINE": return { ...e, start: shift(e.start), end: shift(e.end) };
        case "LWPOLYLINE": return {
          ...e, points: e.points.map(shift),
          ...(e.hatch ? { hatch: { ...e.hatch, loops: e.hatch.loops.map((l) => l.map(shift)) } } : {}),
        };
        default: return e;
      }
    });
    b.blocks[name] = {
      name, base: { x: 0, y: 0, z: 0 },
      entities: rel(tmp), attdefs,
      description: `Titleblock ${tb?.name ?? "Standard"} for sheet ${sheet.number}`,
    };
    b.stats.blocks.push(name);
    b.entities.push({
      type: "INSERT", layer: b.layer("Titleblock"),
      name, position: origin, attributes,
    });
  }

  // Placeholder watermark (over the titleblock, as on screen/PDF).
  if (layout.placeholder) {
    const wm = layout.placeholder;
    b.entities.push({
      type: "TEXT", layer: b.layer("Placeholder"),
      position: b.td(wm.cx, wm.cy + wm.fontSizeMm * 0.35),
      height: wm.fontSizeMm, value: wm.text, align: "center", bold: true,
      rgb: hexToRgb("#94a3b8") ?? 0x94a3b8,
      rotation: -wm.angleDeg,
      transparency: Math.round((1 - wm.opacity) * 100),
    });
  }

  // Revision table.
  if (input.revisionTable && input.revisionTable.rows.length) {
    const t = input.revisionTable;
    const drawRow = (
      rowIndex: number,
      cells: Array<{ x: number; width: number; text: string; bold: boolean; rgb: number }>,
      fillRgb: number,
    ) => {
      const topY = t.y + rowIndex * t.rowHeight;
      b.rect("RevisionTable", t.x, topY, t.width, t.rowHeight, {
        rgb: 0xccd4e0, lineweight: 0.13, fillRgb,
      });
      for (const cell of cells) {
        if (!cell.text) continue;
        b.text("RevisionTable", t.x + cell.x + 2,
          topY + t.rowHeight - 1.6, 2.9, cell.text,
          { bold: cell.bold, rgb: cell.rgb });
      }
    };
    drawRow(0, t.columns.map((c) => ({
      x: c.x, width: c.width, text: c.label, bold: true, rgb: INK,
    })), 0xe3e8f0);
    t.rows.forEach((row, i) => {
      drawRow(i + 1, t.columns.map((c) => ({
        x: c.x, width: c.width, text: row[c.key] ?? "",
        bold: c.key === "rev",
        rgb: c.key === "rev" || c.key === "description" ? INK : MUTED,
      })), i % 2 === 0 ? 0xffffff : 0xf8fafc);
    });
  }

  // North arrow insert (shared block; rotation carries true north).
  if (layout.northArrow.visible) {
    const name = northArrowBlock(b, layout.northArrow.r, usedBlockNames);
    b.entities.push({
      type: "INSERT", layer: b.layer("NorthArrow"), name,
      position: b.td(layout.northArrow.cx, layout.northArrow.cy),
      ...((input.trueNorthAngle ?? 0)
        ? { rotation: -(input.trueNorthAngle ?? 0) } : {}),
    });
  }

  return {
    name: "", // filled by caller (uniqueness across the set)
    entities: b.entities,
    paper: String(sheet.size),
  };
}

/**
 * Build one DXF document for a set of sheets: one paper-space layout
 * per sheet (names kept in the LAYOUT objects), shared layer table
 * and block table, empty model space. Separate-file export calls this
 * once per sheet.
 */
export function buildSheetsCadDocument(
  inputs: SheetCadInput[], opts: SheetCadOptions,
): { doc: DxfDocument; stats: SheetCadStats } {
  if (!inputs.length) throw new Error("Nothing to export: no sheets selected.");
  const stats: SheetCadStats = {
    sheets: inputs.length, entities: 0, byLayer: {}, unmapped: [],
    hatchUnknown: [], hatchApproximated: [], clipped: 0, skipped: {},
    imagesNotCarried: 0, logosByName: [], missingViewports: [], blocks: [],
  };
  const shared = {
    blocks: {} as Record<string, DxfBlockDef>,
    usedBlockNames: new Set<string>(),
    layers: new Map<string, DxfLayer>(),
    linetypes: {} as Record<string, number[]>,
    stats,
  };
  const usedLayoutNames = new Set<string>();
  const layouts = inputs.map((input) => {
    const built = buildSheet(input, opts, shared);
    return {
      name: layoutName(input.sheet, usedLayoutNames),
      entities: built.entities,
      viewports: [],
      paper: built.paper,
    };
  });
  stats.entities = layouts.reduce((n, l) => n + l.entities.length, 0)
    + Object.values(shared.blocks)
      .reduce((n, blk) => n + blk.entities.length, 0);
  stats.unmapped.sort();
  return {
    doc: {
      layers: [{ name: "0", color: 7 }, ...shared.layers.values()],
      entities: [],
      layouts,
      blocks: shared.blocks,
      units: "mm",
      sourceFormat: "cad-engine",
      linetypes: shared.linetypes,
      activeLayout: layouts[0]?.name,
    },
    stats,
  };
}
