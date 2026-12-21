/**
 * SVG renderer for Scene2D.
 *
 * Supports the `hatch` SceneEntity kind via SVG `<pattern>` defs. Each
 * unique (pattern, color, scale) tuple produces one `<pattern>` element
 * in the SVG `<defs>` block, referenced by `fill="url(#pattern-id)"`.
 */

import type { Scene2D, SceneEntity, StrokeStyle } from "../scene";
import { paperToWorld } from "../scene";
import { getPattern as getHatchPattern } from "../hatch-patterns";
import { generateFillPatternGeometry } from "../../fill-patterns/types";
import { fillPatternsStore } from "../../fill-patterns/store";
import { clipLinesToPolygon } from "../../filled-regions/polygon";
import { mtextLineBreaks } from "../../drawings/mtext";
import { TEXT_LINE_PITCH } from "../../cad-viewer/viewer-math";

const SVG_NS = "http://www.w3.org/2000/svg";

export interface SvgRenderOptions {
  scale: number;
  padding: number;
  widthPx: number;
  heightPx: number;
  /**
   * Annotation crop boundary (R14), world XZ metres. When present, the
   * annotation layer alone is clipped to it — model layers are untouched.
   * Absent = annotation is not clipped (Revit with Annotation Crop off).
   */
  annotationCrop?: { minX: number; minZ: number; maxX: number; maxZ: number } | null;
}

export function renderSceneToSvg(scene: Scene2D, opts: SvgRenderOptions): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("xmlns", SVG_NS);
  svg.setAttribute("width", String(opts.widthPx));
  svg.setAttribute("height", String(opts.heightPx));

  const pad = opts.padding;
  const vbMinX = scene.bounds.minX - pad;
  const vbMinY = -(scene.bounds.maxZ + pad);
  const vbW = (scene.bounds.maxX - scene.bounds.minX) + 2 * pad;
  const vbH = (scene.bounds.maxZ - scene.bounds.minZ) + 2 * pad;
  svg.setAttribute("viewBox", `${vbMinX} ${vbMinY} ${vbW} ${vbH}`);

  // Build <defs> block for any hatch patterns used in the scene.
  const defs = document.createElementNS(SVG_NS, "defs");
  svg.appendChild(defs);

  // Track which patterns we've already defined to avoid duplicates.
  const definedPatterns = new Set<string>();

  // Pre-scan: collect all hatch entities and define their patterns up front.
  const allEntities: SceneEntity[] = [
    ...scene.layers.below,
    ...scene.layers.grid,
    ...scene.layers.project,
    ...scene.layers.overhead,
    ...scene.layers.cut,
    ...scene.layers.symbols,
    ...(scene.layers.detail ?? []),
    ...scene.layers.annotation,
  ];
  for (const e of allEntities) {
    if (e.kind !== "hatch") continue;
    // Tile patterns (foreground and background) get SVG <pattern>
    // defs; registry patterns without a tile (detail/user) draw as
    // clipped lines in drawEntity instead.
    for (const [pattern, color] of [
      [e.pattern, e.color],
      [e.backgroundPattern ?? "", e.backgroundColor ?? e.color],
    ] as Array<[string, string]>) {
      if (!pattern || pattern === "poche" || pattern === "none") continue;
      if (!getHatchPattern(pattern)) continue;
      const patternKey = `${pattern}-${color}-${e.scale}`;
      if (definedPatterns.has(patternKey)) continue;
      definedPatterns.add(patternKey);
      defineHatchPattern(defs, pattern, color, e.scale, patternKey);
    }
  }

  const order: Array<[string, SceneEntity[]]> = [
    ["below", scene.layers.below],
    ["grid", scene.layers.grid],
    ["project", scene.layers.project],
    ["overhead", scene.layers.overhead],
    ["cut", scene.layers.cut],
    ["symbols", scene.layers.symbols],
    // Detail items (regions) over the model, under annotation: a masking
    // region covers geometry, never a dimension.
    ["detail", scene.layers.detail ?? []],
    ["annotation", scene.layers.annotation],
  ];

  // R14: the annotation crop is a second clipPath on the annotation layer
  // only — model layers are never clipped by it.
  const annoCrop = opts.annotationCrop;
  if (annoCrop && annoCrop.maxX > annoCrop.minX && annoCrop.maxZ > annoCrop.minZ) {
    const cp = document.createElementNS(SVG_NS, "clipPath");
    cp.setAttribute("id", "obs-anno-crop-clip");
    const rect = document.createElementNS(SVG_NS, "rect");
    rect.setAttribute("x", String(annoCrop.minX));
    rect.setAttribute("y", String(-annoCrop.maxZ));
    rect.setAttribute("width", String(annoCrop.maxX - annoCrop.minX));
    rect.setAttribute("height", String(annoCrop.maxZ - annoCrop.minZ));
    cp.appendChild(rect);
    defs.appendChild(cp);
  }

  for (const [name, entities] of order) {
    const g = document.createElementNS(SVG_NS, "g");
    g.setAttribute("data-layer", name);
    if (name === "annotation" && annoCrop && annoCrop.maxX > annoCrop.minX && annoCrop.maxZ > annoCrop.minZ) {
      g.setAttribute("clip-path", "url(#obs-anno-crop-clip)");
    }
    for (const e of entities) drawEntity(g, e, opts.scale);
    svg.appendChild(g);
  }

  return svg;
}

/**
 * Define an SVG <pattern> element for a hatch pattern + color + scale.
 * The pattern is referenced via `fill="url(#patternKey)"`.
 *
 * Patterns tile across the SVG via patternUnits="userSpaceOnUse" so they
 * stay aligned to the world coordinate system regardless of element position.
 */
function defineHatchPattern(
  defs: SVGDefsElement,
  patternId: string,
  color: string,
  scale: number,
  patternKey: string,
): void {
  // The pattern library expects polygons in world coords; we need to compute
  // the tile size and place line segments inside the tile.
  const pattern = getHatchPattern(patternId);
  if (!pattern) return;

  const tileW = pattern.tile[0] * 0.001 * scale;
  const tileH = pattern.tile[1] * 0.001 * scale;
  if (tileW <= 0 || tileH <= 0) return;

  // Note: SVG Y is flipped relative to world Z. We draw the pattern tile
  // at (0, 0) with size (tileW, tileH) and let SVG flip via the polygon's
  // path commands (which already use -z for Y).
  const pat = document.createElementNS(SVG_NS, "pattern");
  pat.setAttribute("id", patternKey);
  pat.setAttribute("width", String(tileW));
  pat.setAttribute("height", String(tileH));
  pat.setAttribute("patternUnits", "userSpaceOnUse");

  // Add line segments within the tile.
  for (const seg of pattern.segments) {
    const x0 = (seg[0] / pattern.tile[0]) * tileW;
    const y0 = -(seg[1] / pattern.tile[1]) * tileH; // flip Y
    const x1 = (seg[2] / pattern.tile[0]) * tileW;
    const y1 = -(seg[3] / pattern.tile[1]) * tileH;
    const line = document.createElementNS(SVG_NS, "line");
    line.setAttribute("x1", String(x0));
    line.setAttribute("y1", String(y0));
    line.setAttribute("x2", String(x1));
    line.setAttribute("y2", String(y1));
    line.setAttribute("stroke", color);
    line.setAttribute("stroke-width", String(pattern.strokeWidth));
    pat.appendChild(line);
  }

  // Add dots within the tile.
  if (pattern.dots) {
    for (const dot of pattern.dots) {
      const cx = (dot[0] / pattern.tile[0]) * tileW;
      const cy = -(dot[1] / pattern.tile[1]) * tileH;
      const r = dot[2] * 0.001 * scale;
      const circle = document.createElementNS(SVG_NS, "circle");
      circle.setAttribute("cx", String(cx));
      circle.setAttribute("cy", String(cy));
      circle.setAttribute("r", String(r));
      circle.setAttribute("fill", color);
      pat.appendChild(circle);
    }
  }

  defs.appendChild(pat);
}

function drawEntity(parent: SVGGElement, e: SceneEntity, viewScale: number): void {
  switch (e.kind) {
    case "line": {
      const el = document.createElementNS(SVG_NS, "line");
      el.setAttribute("x1", String(e.x1));
      el.setAttribute("y1", String(-e.z1));
      el.setAttribute("x2", String(e.x2));
      el.setAttribute("y2", String(-e.z2));
      applyStroke(el, e.stroke, viewScale);
      if (e.source) el.setAttribute("data-source", e.source);
      parent.appendChild(el);
      break;
    }
    case "polyline": {
      const d = e.points.map((p, i) => `${i === 0 ? "M" : "L"}${p[0]} ${-p[1]}`).join(" ") + (e.closed ? " Z" : "");
      const el = document.createElementNS(SVG_NS, "path");
      el.setAttribute("d", d);
      if (e.fill) {
        el.setAttribute("fill", e.fill.color);
        el.setAttribute("fill-opacity", String(e.fill.opacity));
      } else el.setAttribute("fill", "none");
      applyStroke(el, e.stroke, viewScale);
      if (e.source) el.setAttribute("data-source", e.source);
      parent.appendChild(el);
      break;
    }
    case "arc": {
      const cx = e.cx;
      const cy = -e.cz;
      const r = e.r;
      const x0 = cx + Math.cos(e.a0) * r;
      const y0 = cy - Math.sin(e.a0) * r;
      const x1 = cx + Math.cos(e.a1) * r;
      const y1 = cy - Math.sin(e.a1) * r;
      const large = Math.abs(e.a1 - e.a0) > Math.PI ? 1 : 0;
      const sweep = e.a1 > e.a0 ? 0 : 1;
      const el = document.createElementNS(SVG_NS, "path");
      el.setAttribute("d", `M ${x0} ${y0} A ${r} ${r} 0 ${large} ${sweep} ${x1} ${y1}`);
      el.setAttribute("fill", "none");
      applyStroke(el, e.stroke, viewScale);
      if (e.source) el.setAttribute("data-source", e.source);
      parent.appendChild(el);
      break;
    }
    case "circle": {
      const el = document.createElementNS(SVG_NS, "circle");
      el.setAttribute("cx", String(e.cx));
      el.setAttribute("cy", String(-e.cz));
      el.setAttribute("r", String(e.r));
      el.setAttribute("fill", e.fill ? e.fill.color : "none");
      if (e.fill) el.setAttribute("fill-opacity", String(e.fill.opacity));
      applyStroke(el, e.stroke, viewScale);
      if (e.source) el.setAttribute("data-source", e.source);
      parent.appendChild(el);
      break;
    }
    case "text": {
      const el = document.createElementNS(SVG_NS, "text");
      el.setAttribute("x", String(e.x));
      el.setAttribute("y", String(-e.z));
      el.setAttribute("text-anchor", e.anchor);
      el.setAttribute("dominant-baseline", "middle");
      el.setAttribute("fill", e.color);
      if (e.opacity !== undefined) el.setAttribute("fill-opacity", String(e.opacity));
      el.setAttribute("font-family", "Arial, system-ui, sans-serif");
      el.setAttribute("font-size", String(paperToWorld(e.sizePt, viewScale)));
      // Text type style (Batch 5 Wave 2): bold/italic are real font
      // styles; width factor scales the run horizontally about the
      // anchor point, the same advance the wrap measured with.
      if (e.bold) el.setAttribute("font-weight", "700");
      if (e.italic) el.setAttribute("font-style", "italic");
      const wf = e.widthFactor && e.widthFactor !== 1 ? e.widthFactor : null;
      const transforms: string[] = [];
      if (e.rotation) transforms.push(`rotate(${e.rotation} ${e.x} ${-e.z})`);
      if (wf) transforms.push(`translate(${e.x} ${-e.z}) scale(${wf} 1) translate(${-e.x} ${e.z})`);
      if (transforms.length) el.setAttribute("transform", transforms.join(" "));
      // A note carries its paragraphs as `\P` codes (or real newlines once a reader
      // has decoded them). Draw one tspan per line, spaced by the text's own line
      // spacing, so the sheet and its PDF show the same break the canvas does.
      const textLines = mtextLineBreaks(e.text).split("\n");
      if (textLines.length > 1) {
        const sizeWorld = paperToWorld(e.sizePt, viewScale);
        const pitch = sizeWorld * Math.max(e.lineSpacing ?? 1, 0.1) * TEXT_LINE_PITCH;
        const first = -((textLines.length - 1) / 2) * pitch;
        textLines.forEach((line, i) => {
          const tspan = document.createElementNS(SVG_NS, "tspan");
          tspan.setAttribute("x", String(e.x));
          tspan.setAttribute("y", String(-e.z + first + i * pitch));
          tspan.textContent = line;
          el.appendChild(tspan);
        });
      } else {
        el.textContent = textLines[0] ?? "";
      }
      parent.appendChild(el);

      // Render leader line + arrowhead if the text note has a leader.
      if (e.leader && e.leaderTarget) {
        const [tx, tz] = e.leaderTarget;
        const lineEl = document.createElementNS(SVG_NS, "line");
        lineEl.setAttribute("x1", String(e.x));
        lineEl.setAttribute("y1", String(-e.z));
        lineEl.setAttribute("x2", String(tx));
        lineEl.setAttribute("y2", String(-tz));
        lineEl.setAttribute("stroke", e.color);
        if (e.opacity !== undefined) lineEl.setAttribute("stroke-opacity", String(e.opacity));
        lineEl.setAttribute("stroke-width", String(paperToWorld(0.18, viewScale)));
        parent.appendChild(lineEl);

        // Arrowhead at target.
        if (e.arrowhead) {
          const dx = tx - e.x;
          const dz = -tz - (-e.z);
          const len = Math.hypot(dx, dz) || 1;
          const ux = dx / len, uz = dz / len;
          const arrowSize = paperToWorld(1.5, viewScale);
          // Two arrowhead lines at ±30° from the leader direction.
          for (const sign of [-1, 1]) {
            const cos = Math.cos(sign * Math.PI / 6);
            const sin = Math.sin(sign * Math.PI / 6);
            const ax = tx - (ux * cos - uz * sin) * arrowSize;
            const ay = -tz - (uz * cos + ux * sin) * arrowSize;
            const arrow = document.createElementNS(SVG_NS, "line");
            arrow.setAttribute("x1", String(tx));
            arrow.setAttribute("y1", String(-tz));
            arrow.setAttribute("x2", String(ax));
            arrow.setAttribute("y2", String(ay));
            arrow.setAttribute("stroke", e.color);
            if (e.opacity !== undefined) arrow.setAttribute("stroke-opacity", String(e.opacity));
            arrow.setAttribute("stroke-width", String(paperToWorld(0.18, viewScale)));
            parent.appendChild(arrow);
          }
        }
      }
      break;
    }
    case "image": {
      const el = document.createElementNS(SVG_NS, "image");
      el.setAttribute("x", String(e.x));
      el.setAttribute("y", String(-e.z));
      el.setAttribute("width", String(e.w));
      el.setAttribute("height", String(e.h));
      el.setAttribute("href", e.href);
      el.setAttribute("preserveAspectRatio", "xMidYMid meet");
      if (e.alt) el.setAttribute("data-alt", e.alt);
      if (e.source) el.setAttribute("data-source", e.source);
      parent.appendChild(el);
      break;
    }
    case "hatch": {
      // Background layer first (Wave 3), then foreground. Tile
      // patterns fill via the <pattern> defs registered above;
      // detail/user registry patterns draw as lines clipped to the
      // polygon; "poche" is a solid foreground, "none" background-only.
      const d = e.polygon.map((p, i) => `${i === 0 ? "M" : "L"}${p[0]} ${-p[1]}`).join(" ") + " Z";
      const drawLayer = (pattern: string | null | undefined, color: string) => {
        if (pattern === "none") return;
        if (!pattern || pattern === "poche") {
          const el = document.createElementNS(SVG_NS, "path");
          el.setAttribute("d", d);
          el.setAttribute("fill", color);
          el.setAttribute("fill-opacity", String(e.opacity ?? 1));
          el.setAttribute("stroke", color);
          el.setAttribute("stroke-width", "0");
          if (e.source) el.setAttribute("data-source", e.source);
          parent.appendChild(el);
          return;
        }
        if (getHatchPattern(pattern)) {
          const el = document.createElementNS(SVG_NS, "path");
          el.setAttribute("d", d);
          el.setAttribute("fill", `url(#${pattern}-${color}-${e.scale})`);
          if (e.opacity !== undefined) el.setAttribute("opacity", String(e.opacity));
          el.setAttribute("stroke", color);
          el.setAttribute("stroke-width", "0");
          if (e.source) el.setAttribute("data-source", e.source);
          parent.appendChild(el);
          return;
        }
        const geo = generateFillPatternGeometry(
          pattern, e.polygon, e.scale, fillPatternsStore.list(),
        );
        const clipped = clipLinesToPolygon(
          geo.lines.map((l) => ({ x1: l.x0, y1: l.y0, x2: l.x1, y2: l.y1 })),
          e.polygon.map(([x, z]) => ({ x, y: z })),
        );
        for (const l of clipped) {
          const line = document.createElementNS(SVG_NS, "line");
          line.setAttribute("x1", String(l.x1));
          line.setAttribute("y1", String(-l.y1));
          line.setAttribute("x2", String(l.x2));
          line.setAttribute("y2", String(-l.y2));
          line.setAttribute("stroke", color);
          line.setAttribute("stroke-width", String(paperToWorld(0.18, viewScale)));
          if (e.opacity !== undefined) line.setAttribute("stroke-opacity", String(e.opacity));
          if (e.source) line.setAttribute("data-source", e.source);
          parent.appendChild(line);
        }
        for (const dot of geo.dots) {
          const circle = document.createElementNS(SVG_NS, "circle");
          circle.setAttribute("cx", String(dot.x));
          circle.setAttribute("cy", String(-dot.y));
          circle.setAttribute("r", String(dot.radius));
          circle.setAttribute("fill", color);
          if (e.opacity !== undefined) circle.setAttribute("fill-opacity", String(e.opacity));
          parent.appendChild(circle);
        }
      };
      if (e.backgroundPattern || e.backgroundColor) {
        drawLayer(e.backgroundPattern ?? null, e.backgroundColor ?? e.color);
      }
      drawLayer(e.pattern, e.color);
      break;
    }
    default:
      break;
  }
}

function applyStroke(el: SVGElement, stroke: StrokeStyle, viewScale: number): void {
  el.setAttribute("stroke", stroke.color);
  if (stroke.opacity !== undefined) {
    el.setAttribute("stroke-opacity", String(Math.min(1, Math.max(0, stroke.opacity))));
  }
  el.setAttribute("stroke-width", String(paperToWorld(stroke.widthPt, viewScale)));
  el.setAttribute("stroke-linecap", "round");
  el.setAttribute("stroke-linejoin", "round");
  if (stroke.dash) {
    el.setAttribute("stroke-dasharray", stroke.dash.map((d) => paperToWorld(d, viewScale)).join(" "));
  }
}