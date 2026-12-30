/**
 * Sheet composer — renders a production sheet as WYSIWYG SVG.
 *
 * The exported sheet must be the sheet you see: real viewport geometry
 * (same render pipeline as the live panel — generateScene → annotation
 * layer → computeViewportTransform → renderSceneToSvg), the sheet's own
 * editable titleblock fields, and the standard furniture (view title
 * captions, graphic scale bars, north arrow).
 *
 * Lives outside `sheets.ts` on purpose: `sheets.ts` is the store (no view
 * imports), while this module composes stores + view generators. The one-way
 * edge composer → store keeps the module graph cycle-free.
 */
import {
  getSheet, getSheetList, getViewportType, listSheets, listTitleblocks,
} from "./sheets";
import { resolveViewportStyle } from "./viewport-types";
import { getView } from "../views/store";
import { generateSceneForView } from "../views/generators/index";
import { renderSceneToSvg } from "../views/renderers/svg";
import { buildAnnotationLayer } from "../views/annotation-layer";
import { withAnnotationLayer } from "../views/scene-annotation-merge";
import { computeViewportTransform } from "../views/sheet-layout";
import { emptyScene, type Scene2D } from "../views/scene";
import type { SheetDef, SheetViewport } from "../projects/types";
import {
  northArrowSvg, scaleBarLayout, scaleBarSvg, sheetIdentityText,
  stackedRowSlots, titleblockRows, viewTitleText,
} from "./sheet-furniture";
import {
  SHEET_BAR_INSET_MM, emptyViewportText, missingViewportText,
  sheetCaptionLayout, sheetRenderLayout, titleblockFieldPitch,
  type SheetRenderLayout,
} from "./sheet-render-core";
import { getProjectInfoContext } from "../projects/project-info-context";
import {
  getSheetRevisions, listAllRevisions, listCloudsForSheet,
  revisionShortLabel,
} from "../revisions/model";
import { buildSheetListRows, sheetListTableSvg } from "./sheet-list";
import { sheetCloudDrawList } from "../revisions/cloud-renderer";
import { injectRevisionTableIntoSvg } from "../revisions/titleblock";
import { getNorthState } from "../north/north";

// Border margin, north arrow, caption clamp and watermark geometry all
// come from sheet-render-core (Batch 6 Wave 4): the composer used to
// carry its own 10 mm margin, so the exported SVG's titleblock sat
// 4 mm inside the live panel's and the PDF's.

function escapeXml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sceneEntityCount(scene: Scene2D): number {
  const l = scene.layers;
  return l.cut.length + l.project.length + l.overhead.length + l.below.length +
    l.grid.length + (l.detail?.length ?? 0) + l.annotation.length + l.symbols.length;
}

/** Same pipeline as the PDF composer and the live panel: generator + annotation layer. */
async function baseSceneForView(viewId: string): Promise<Scene2D> {
  const v = getView(viewId);
  if (!v) return emptyScene();
  return generateSceneForView(v);
}

function missingViewportSvg(vp: SheetViewport, message: string): string {
  return (
    `<rect x="${vp.x}" y="${vp.y}" width="${vp.width}" height="${vp.height}" ` +
    `fill="#fee2e2" stroke="#ef4444" stroke-width="0.5" stroke-dasharray="2 1"/>` +
    `<text x="${vp.x + vp.width / 2}" y="${vp.y + vp.height / 2}" text-anchor="middle" ` +
    `font-size="4" fill="#991b1b" font-family="sans-serif">${escapeXml(message)}</text>`
  );
}

/** Compose one viewport: clipped scene content + border + Revit-style caption + scale bar. */
async function viewportSvg(
  sheet: SheetDef, vp: SheetViewport, layout: SheetRenderLayout,
): Promise<{ clip: string; body: string; drawnScale: number | undefined }> {
  const drawingBottomMm = layout.drawingBottom;
  const view = getView(vp.viewId);
  const parts: string[] = [];
  // The clipPath has to live in <defs> while the viewport it clips has to be
  // drawn. Kept apart here: the two used to share one string, and the caller
  // sorted whole viewport strings into <defs> by looking at their first line,
  // so every viewport (scene, border, caption, scale bar) ended up inside
  // <defs> and an exported sheet showed nothing but its titleblock.
  let clip = "";
  let barLengthMm = 0;
  let captionTitle = "";
  let caption: { titleY: number; barBaselineY: number; clamped: boolean } | null = null;
  let scaleDenom = 100;
  let drawnScale: number | undefined;

  const style = resolveViewportStyle(vp, getViewportType(vp.viewportTypeId));
  if (!view) {
    parts.push(missingViewportSvg(vp, missingViewportText(vp.viewId)));
    captionTitle = viewTitleText(vp, vp.viewType || "View", scaleDenom, style.titleStyle);
  } else {
    // Annotations must be built at the viewport's EFFECTIVE scale (the scale
    // the viewport actually shows), not the view's declared scale — a
    // content-fit viewport recomputes scaleDenom from the scene bounds.
    const base = await baseSceneForView(vp.viewId);
    const tf = computeViewportTransform(vp, sheet, view, base);
    scaleDenom = tf.scaleDenom;
    drawnScale = tf.scaleDenom;
    const ann = buildAnnotationLayer(view.id, scaleDenom, undefined, { fallbackTemplateId: view.templateId ?? null });
    const scene: Scene2D = withAnnotationLayer(base, ann.entities, ann.detailEntities);
    if (sceneEntityCount(scene) === 0) {
      parts.push(missingViewportSvg(vp, emptyViewportText(vp.title || view.name, view.kind)));
    } else {
      const clipId = "vpclip-" + vp.id.replace(/[^a-z0-9-]/gi, "_");
      const sceneSvg = renderSceneToSvg(scene, {
        scale: scaleDenom,
        padding: 0,
        widthPx: tf.widthMm,
        heightPx: tf.heightMm,
      });
      // Clip to the viewport RECT, rotate the content inside it
      // (Batch 6 Wave 2): the clip lives in sheet space on the outer
      // group, the rotation on the inner group about the rect centre.
      clip = `<clipPath id="${clipId}"><rect x="${vp.x}" y="${vp.y}" width="${vp.width}" height="${vp.height}"/></clipPath>`;
      const rotate = tf.rotation
        ? ` transform="rotate(${tf.rotation} ${tf.centerX} ${tf.centerY})"` : "";
      parts.push(
        `<g clip-path="url(#${clipId})"><g${rotate}>` +
        `<svg x="${tf.x}" y="${tf.y}" width="${tf.widthMm}" height="${tf.heightMm}" ` +
        `viewBox="${tf.viewBox.x} ${tf.viewBox.y} ${tf.viewBox.w} ${tf.viewBox.h}" ` +
        `preserveAspectRatio="xMidYMid slice">${sceneSvg.innerHTML}</svg>` +
        `</g></g>`,
      );
    }
    captionTitle = viewTitleText(vp, view.name, tf.scaleDenom, style.titleStyle);
  }

  // Border + caption + scale bar (mirrors the PDF composer exactly).
  // Caption and bar stay horizontal below the rect however the content
  // is rotated; a "none" title style prints no caption at all.
  if (style.borderStyle !== "none") {
    const dash = style.borderStyle === "dashed" ? ` stroke-dasharray="3 2"` : "";
    parts.push(
      `<rect x="${vp.x}" y="${vp.y}" width="${vp.width}" height="${vp.height}" ` +
      `fill="none" stroke="#334155" stroke-width="0.3"${dash}/>`,
    );
  }
  caption = sheetCaptionLayout(vp, layout);
  if (captionTitle) {
    parts.push(
      `<text x="${vp.x}" y="${caption.titleY.toFixed(2)}" font-size="3" font-weight="600" ` +
      `fill="#334155" font-family="sans-serif">${escapeXml(captionTitle)}</text>`,
    );
  }
  if (vp.viewType !== "schedule" && style.showScaleBar) {
    const barLayout = scaleBarLayout(scaleDenom);
    barLengthMm = barLayout.barLengthMm;
    if (vp.width >= barLengthMm + SHEET_BAR_INSET_MM && caption.barBaselineY < drawingBottomMm) {
      parts.push(scaleBarSvg(vp.x + SHEET_BAR_INSET_MM, caption.barBaselineY, barLayout));
    }
  }
  return { clip, body: parts.join("\n"), drawnScale };
}

/**
 * Render the full sheet as a standalone SVG document (mm units, 1mm = 1user
 * unit). WYSIWYG: viewport scenes, editable titleblock fields, view-title
 * captions, graphic scale bars, north arrow.
 */
export async function renderSheetSvg(sheetId: string): Promise<string> {
  const sheet = getSheet(sheetId);
  if (!sheet) return "";
  const tb = listTitleblocks().find((t) => t.id === sheet.titleblockId);
  // One shared sheet geometry (Batch 6 Wave 4 render core): border,
  // titleblock, north arrow, caption clamp, watermark — the same
  // numbers the live panel and the PDF draw from.
  const trueNorthAngle = getNorthState().trueNorthAngle;
  const layout = sheetRenderLayout(sheet, tb, { trueNorthAngle });
  const { sheetW: w, sheetH: h } = layout;
  const geo = layout.titleblock;
  const today = new Date().toISOString().slice(0, 10);

  const vpParts: Array<{ clip: string; body: string }> = [];
  const drawnScales: Array<number | undefined> = [];
  for (const vp of sheet.viewports) {
    const part = await viewportSvg(sheet, vp, layout);
    vpParts.push({ clip: part.clip, body: part.body });
    drawnScales.push(part.drawnScale);
  }

  const revs = getSheetRevisions(sheetId);
  const rows = titleblockRows(
    tb, sheet, today, sheet.viewports.map((v) => v.scale), drawnScales,
    {
      project: getProjectInfoContext(),
      revisionLabel: revs.length ? revs[revs.length - 1].sequenceLabel : undefined,
    },
  );
  const na = layout.northArrow;
  const naSvg = na.visible ? northArrowSvg(na.cx, na.cy, na.r, trueNorthAngle) : "";
  const { perCol, pitch } = titleblockFieldPitch(geo, rows.length);
  const slots = geo.fieldStacked ? stackedRowSlots(geo, rows) : [];
  const fields = rows
    .map((r, i) => {
      const col = Math.floor(i / perCol);
      const row = i % perCol;
      const x = geo.fields.x + col * geo.fields.columnWidth;
      const y = geo.fields.y + row * pitch;
      if (geo.fieldStacked) {
        // Narrow strip: the label sits above its value, and a long value wraps
        // to a second line at its own size (never smaller than the label), with
        // the last line ellipsised.
        const slot = slots[i];
        const lines = slot.lines
          .map((ln, k) => `<text x="${x.toFixed(2)}" y="${(slot.labelY + 3 + k * 3.4).toFixed(2)}" font-size="3.1" fill="#0f172a" font-family="sans-serif">${escapeXml(ln)}</text>`)
          .join("");
        return (
          `<text x="${x.toFixed(2)}" y="${slot.labelY.toFixed(2)}" font-size="2.5" fill="#64748b" font-family="sans-serif" font-weight="600">${escapeXml(r.label)}</text>` + lines
        );
      }
      return (
        `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" font-size="3.5" fill="#0f172a" font-family="sans-serif">` +
        `<tspan font-weight="600">${escapeXml(r.label)}:</tspan> ${escapeXml(r.value)}</text>`
      );
    })
    .join("");
  const logoSvg = tb?.logoDataUrl
    ? `<image href="${escapeXml(tb.logoDataUrl)}" x="${geo.logo.x}" y="${geo.logo.y}" ` +
      `width="${geo.logo.width}" height="${geo.logo.height}" preserveAspectRatio="xMidYMid meet"/>`
    : tb?.logoName
      ? `<text x="${geo.logo.x}" y="${geo.logo.y + 6}" font-size="3.5" fill="#475569" font-family="sans-serif">${escapeXml(tb.logoName)}</text>`
      : "";
  const wm = layout.placeholder;
  const placeholderSvg = wm
    ? `<text x="${wm.cx}" y="${wm.cy}" text-anchor="middle" font-size="${wm.fontSizeMm}" font-weight="700" ` +
      `fill="#94a3b8" opacity="${wm.opacity}" font-family="sans-serif" ` +
      `transform="rotate(${wm.angleDeg} ${wm.cx} ${wm.cy})">${wm.text}</text>`
    : "";

  // Sheet-level notes (general notes / key labels placed outside
  // viewports) and placed Sheet List tables (Wave 3), which render
  // their definition live against the current sheets — never the
  // rows as they were when placed. A missing list says so.
  const noteSvg = (sheet.annotations ?? [])
    .map((a) => {
      if (a.kind === "sheet-list") {
        const def = a.listId ? getSheetList(a.listId) : undefined;
        if (!def) {
          return `<text x="${a.x}" y="${a.y}" font-size="3.2" fill="#b91c1c" font-family="sans-serif">Sheet List missing: ${escapeXml(a.text || a.listId || "")}</text>`;
        }
        return sheetListTableSvg(
          def, buildSheetListRows(listSheets(), def), a.x, a.y, a.width,
        );
      }
      return `<text x="${escapeXml(String(a.x))}" y="${escapeXml(String(a.y))}" font-size="3.2" fill="#0f172a" font-family="sans-serif">${escapeXml(a.text)}</text>`;
    })
    .join("\n  ");

  // Sheet-bound revision clouds (Batch 5 Wave 4): same draw list as
  // the live panel and the PDF, sheet millimetres, y down.
  const seqById = new Map(listAllRevisions().map((r) => [
    r.id, { sequence: r.sequence, label: revisionShortLabel(r) },
  ]));
  const cloudSvg = sheetCloudDrawList(listCloudsForSheet(sheet.id), seqById)
    .map((c) =>
      `<polyline points="${c.polyline.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ")}" fill="none" stroke="#ef4444" stroke-width="0.35"/>` +
      `<polygon points="${c.triangle.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ")}" fill="#ffffff" stroke="#ef4444" stroke-width="0.35"/>` +
      `<text x="${c.center[0].toFixed(2)}" y="${(c.center[1] + 1.1).toFixed(2)}" text-anchor="middle" font-size="3" font-weight="700" fill="#ef4444" font-family="sans-serif">${escapeXml(c.label)}</text>`,
    )
    .join("\n  ");

  const border = layout.border;
  // The identity line and its subtitle share one anchor point in the layout
  // but not one baseline. Drawn at the same y they overprint: on A3 the
  // issued SVG read "A-001 ... Sheet 1" smeared through "Open BIM Studio ·
  // Production Sheet", because the identity is set at 6 mm and the subtitle
  // at 3.5 mm about the same origin. The PDF (sheet-pdf.ts) and DWG
  // (sheet-to-cad.ts) exporters already drop the subtitle 6 mm below the
  // identity; the SVG now does the same. The rotated studio strip reads up
  // the sheet, so there the subtitle steps to the side and keeps the
  // identity's baseline.
  const subX = geo.identityRotated ? geo.identity.x - 7 : geo.identity.x;
  const subY = geo.identityRotated ? geo.identity.y : geo.identity.y + 6;
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">
  <defs>${vpParts.map((p) => p.clip).join("")}</defs>
  <rect x="0" y="0" width="${w}" height="${h}" fill="#ffffff"/>
  <rect x="${border.x}" y="${border.y}" width="${border.width}" height="${border.height}"
        fill="none" stroke="#0f172a" stroke-width="0.8"/>
  ${naSvg}
  ${vpParts.map((p) => p.body).join("\n")}
  ${placeholderSvg}
  ${noteSvg}
  ${cloudSvg}
  <!-- Titleblock (${geo.layout}) -->
  <rect x="${geo.rect.x}" y="${geo.rect.y}" width="${geo.rect.width}" height="${geo.rect.height}"
        fill="#f1f5f9" stroke="#0f172a" stroke-width="0.6"/>
  ${logoSvg}
  <text x="${geo.identity.x}" y="${geo.identity.y}" font-size="6" font-weight="700" fill="#0f172a" font-family="sans-serif"${geo.identityRotated ? ` transform="rotate(-90 ${geo.identity.x} ${geo.identity.y})"` : ""}>
    ${escapeXml(sheetIdentityText(sheet))}
  </text>
  <text x="${subX}" y="${subY}" font-size="3.5" fill="#475569" font-family="sans-serif"${geo.identityRotated ? ` transform="rotate(-90 ${subX} ${subY})"` : ""}>
    Open BIM Studio · Production Sheet
  </text>
  ${fields}
</svg>`;

  // Revision history table above the titleblock (same placement as the
  // PDF). Only when the sheet actually has revisions.
  return revs.length
    ? injectRevisionTableIntoSvg(svg, revs, w, h, layout.revisionTable.layout, layout.revisionTable.margin)
    : svg;
}

/** Export the composed sheet as an .svg download. */
export async function exportSheetSvg(sheetId: string, filename?: string): Promise<void> {
  const svg = await renderSheetSvg(sheetId);
  if (!svg) return;
  const sheet = getSheet(sheetId);
  const blob = new Blob([svg], { type: "image/svg+xml" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename ?? `${sheet?.number ?? "sheet"}.svg`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
