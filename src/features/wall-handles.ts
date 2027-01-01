/**
 * BIM-style wall shape handles.
 *
 * When a single wall (or beam / duct / pipe / tray / conduit) is selected:
 *   - Two large blue circles appear at each end (shape handles)
 *   - Two flip arrows appear at the midpoint
 *   - Dragging a shape handle stretches / shrinks the element on the ground
 *   - A temporary dimension appears live while dragging
 *   - Endpoints snap to other wall endpoints within tolerance
 *
 * The overlay is HTML/SVG on top of the canvas, so handles are pixel-sized
 * regardless of camera distance. This matches BIM's presentation exactly.
 */
import * as THREE from "three";
import { ctx } from "../core/context";
import { inputRouter, type Gesture } from "../core/input-router";
import { history } from "./history";
import { notify } from "../core/notify";
import { units } from "../core/units";
import { accuDraw } from "./accudraw";
import { markNativeDimensionModified } from "../modules/native-twin/source-archive";
import { makeAxisLock, projectOnAxis, snapAlongAxis } from "./grip-axis-lock";
import type { AxisLock, XZ } from "./grip-axis-lock";
import type { AuthoredElement } from "../modules/projects/types";

const HANDLE_RADIUS_PX = 8;
const HANDLE_HIT_RADIUS_PX = 12;
const FLIP_HIT_RADIUS_PX = 16;
const SNAP_SCREEN_TOL_PX = 14;
const DIM_OFFSET_PX = 30;
/** Minimum wall height the height grip may produce (m). */
const MIN_WALL_HEIGHT = 0.01;

const WALL_LIKE_TYPES = new Set<string>([
  "wall", "beam", "duct", "pipe", "cable-tray", "conduit", "strip", "mline",
]);

interface ActiveWall { id: string; el: AuthoredElement; }
interface ScreenPt { x: number; y: number; visible: boolean; }
interface HandlePositions { start: ScreenPt | null; end: ScreenPt | null; mid: ScreenPt | null;
  move: ScreenPt | null; height: ScreenPt | null; elev: ScreenPt | null; }

interface DragState {
  wallId: string;
  which: "start" | "end" | "move" | "height" | "elevation";
  baseline: AuthoredElement["params"];
  groundY: number;
  currentWorld: { x: number; z: number };
  snapTarget: { x: number; z: number } | null;
  /** Stretch axis (fixed opposite endpoint → dragged endpoint), captured at drag start. */
  axis: AxisLock | null;
  /** True while Shift is held — perpendicular direction locked, length-only edit. */
  axisLocked: boolean;
  /** Pointer Y at drag start (px) — vertical height/elevation drags. */
  startPointerY?: number;
  /** Baseline scalar: height or elevation at drag start (m). */
  startScalar?: number;
  /** Original midpoint (move grip baseline). */
  originalMid?: { x: number; z: number };
}

class WallHandlesManager {
  private wrap: HTMLDivElement | null = null;
  private svg: SVGSVGElement | null = null;
  private dimG: SVGGElement | null = null;
  private hG: SVGGElement | null = null;
  private drag: DragState | null = null;
  private handlePos: HandlePositions = { start: null, end: null, mid: null, move: null, height: null, elev: null };
  private unsubGesture: (() => void) | null = null;
  private installed = false;
  private rafScheduled = false;
  private authUnsub: (() => void) | null = null;
  private selUnsub: (() => void) | null = null;
  private resizeObserver: ResizeObserver | null = null;
  /** The MEP stretch planner, loaded lazily so authoring's import graph is not
   *  pulled into this overlay's at module evaluation time. */
  private applyStretch: ((runId: string, next: { start?: [number, number]; end?: [number, number]; elevation?: number; endElevation?: number }) => string[]) | null = null;

  init(): void {
    if (this.installed) return;
    this.installed = true;
    this.ensureOverlay();
    this.hookSources();
    void import("./authoring").then((m) => { this.applyStretch = m.applyMepStretchPlan; }).catch(() => { /* the grip still works, just without the planner */ });
    this.unsubGesture = inputRouter.subscribe((g) => this.handle(g), 95);
    try {
      ctx.world.camera.controls.addEventListener("update", () => this.schedule());
    } catch { /* */ }
    ctx.rightHost.addEventListener("pointermove", () => {
      if (!this.drag) this.schedule();
    });
    window.addEventListener("resize", () => this.schedule());
    // The overlay's viewBox is built from the host rect, and the host resizes
    // without the window doing so: opening a workspace panel or a dock narrows
    // it by a few hundred pixels. Without this the handles stay drawn where the
    // old rect put them while the hit test uses the new one.
    try {
      this.resizeObserver = new ResizeObserver(() => this.schedule());
      this.resizeObserver.observe(ctx.rightHost);
    } catch { this.resizeObserver = null; }
    (ctx.features as any).wallHandlesActive = true;
    console.log("[wall-handles] ready");
  }

  private hookSources(): void {
    const auth: any = (ctx.features as any).authoring;
    if (auth?.onAuthoringChange) {
      this.authUnsub = auth.onAuthoringChange(() => this.schedule());
    }
    const sel: any = (ctx.features as any).selection;
    if (sel?.onChange) {
      this.selUnsub = sel.onChange(() => this.schedule());
    }
    this.schedule();
  }

  destroy(): void {
    this.unsubGesture?.();
    this.unsubGesture = null;
    this.authUnsub?.();
    this.selUnsub?.();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    (ctx.features as any).wallHandlesActive = false;
    this.wrap?.remove();
    this.wrap = null;
    this.svg = null;
    this.dimG = null;
    this.hG = null;
    this.installed = false;
  }

  private schedule(): void {
    if (this.rafScheduled) return;
    this.rafScheduled = true;
    requestAnimationFrame(() => {
      this.rafScheduled = false;
      this.render();
    });
  }

  private ensureOverlay(): void {
    if (this.svg) return;
    const host = ctx.rightHost;
    const wrap = document.createElement("div");
    wrap.id = "obs-wall-handles";
    wrap.style.cssText =
      "position:absolute;inset:0;pointer-events:none;z-index:45;overflow:hidden";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
    const dimG = document.createElementNS("http://www.w3.org/2000/svg", "g");
    const hG = document.createElementNS("http://www.w3.org/2000/svg", "g");
    svg.append(dimG, hG);
    wrap.appendChild(svg);
    host.appendChild(wrap);
    this.wrap = wrap;
    this.svg = svg;
    this.dimG = dimG;
    this.hG = hG;
  }

  private activeWall(): ActiveWall | null {
    const auth: any = (ctx.features as any).authoring;
    if (!auth) return null;
    const ids: string[] = auth.getSelectedIds?.() ?? [];
    if (ids.length !== 1) return null;
    const el: AuthoredElement | null = auth.getElementById?.(ids[0]) ?? null;
    if (!el) return null;
    if (!WALL_LIKE_TYPES.has(el.type)) return null;
    if (!el.params.start || !el.params.end) return null;
    if (el.properties?.pinned) return null;
    return { id: el.id, el };
  }

  private activeWallById(id: string): ActiveWall | null {
    const auth: any = (ctx.features as any).authoring;
    const el: AuthoredElement | null = auth?.getElementById?.(id) ?? null;
    if (!el || !el.params.start || !el.params.end) return null;
    return { id: el.id, el };
  }

  private project(x: number, y: number, z: number): ScreenPt | null {
    try {
      const cam = ctx.world.camera.three;
      const rect = ctx.rightHost.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return null;
      const v = new THREE.Vector3(x, y, z).project(cam);
      if (!isFinite(v.x) || !isFinite(v.y)) return null;
      return {
        x: (v.x * 0.5 + 0.5) * rect.width,
        y: (-v.y * 0.5 + 0.5) * rect.height,
        visible: v.z >= -1 && v.z <= 1,
      };
    } catch { return null; }
  }

  private clearAll(): void {
    while (this.dimG?.firstChild) this.dimG.removeChild(this.dimG.firstChild);
    while (this.hG?.firstChild) this.hG.removeChild(this.hG.firstChild);
  }

  private render(): void {
    if (!this.svg || !this.dimG || !this.hG) return;
    this.clearAll();
    this.handlePos = { start: null, end: null, mid: null, move: null, height: null, elev: null };

    const wall = this.drag
      ? this.activeWallById(this.drag.wallId)
      : this.activeWall();
    if (!wall) return;

    const p = wall.el.params;
    if (!p.start || !p.end) return;

    // Each end sits at its own elevation: a sloped run's end handle used to be
    // drawn at the start's level, about a metre below the pipe it belongs to.
    const yStart = p.elevation + 0.02;
    const yEnd = (p.endElevation ?? p.elevation) + 0.02;
    const sx = (this.drag?.which === "start") ? this.drag.currentWorld.x : p.start[0];
    const sz = (this.drag?.which === "start") ? this.drag.currentWorld.z : p.start[1];
    const ex = (this.drag?.which === "end") ? this.drag.currentWorld.x : p.end[0];
    const ez = (this.drag?.which === "end") ? this.drag.currentWorld.z : p.end[1];

    const s = this.project(sx, yStart, sz);
    const e = this.project(ex, yEnd, ez);
    const y = yStart;
    if (!s || !e) return;
    this.handlePos.start = s;
    this.handlePos.end = e;

    const rect = ctx.rightHost.getBoundingClientRect();
    this.svg.setAttribute("viewBox", `0 0 ${rect.width} ${rect.height}`);

    const dx = e.x - s.x;
    const dy = e.y - s.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;

    this.line(this.dimG, s.x, s.y, e.x, e.y, "#2563eb", 1.2, "6 3", 0.7);

    // Shift-locked: dashed amber guide along the stretch axis (visual cue).
    if (this.drag?.axisLocked && this.drag.axis) {
      const ax = this.drag.axis;
      const wl = Math.hypot(ex - sx, ez - sz) || 1;
      const g1 = this.project(ax.ox + ax.dx * -wl, y, ax.oz + ax.dz * -wl);
      const g2 = this.project(ax.ox + ax.dx * 2 * wl, y, ax.oz + ax.dz * 2 * wl);
      if (g1 && g2) this.line(this.dimG, g1.x, g1.y, g2.x, g2.y, "#f59e0b", 1.2, "10 4 2 4", 0.9);
    }

    const mx = (s.x + e.x) / 2;
    const my = (s.y + e.y) / 2;
    this.handlePos.mid = { x: mx, y: my, visible: s.visible && e.visible };

    // Universal 3D Grips — move / height / elevation handles for wall-like
    // elements (parity with the 3D engine grips on other categories).
    // Move diamond: offset off the dimension side so the flip arrows and the
    // temp dimension stay untouched.
    const moveX = mx + nx * -(DIM_OFFSET_PX + 10);
    const moveY = my + ny * -(DIM_OFFSET_PX + 10);
    const mv = { x: moveX, y: moveY, visible: s.visible && e.visible };
    this.handlePos.move = mv;
    this.polygon(this.hG,
      `${moveX},${moveY - 7} ${moveX + 7},${moveY} ${moveX},${moveY + 7} ${moveX - 7},${moveY}`,
      "#22d3ee", "#0b0d12", 1, { handle: "move" });

    // Height grip: triangle at the top of the wall (elevation + height).
    const topY = p.elevation + (Number(p.height) || 0);
    const ht = this.project((sx + ex) / 2, topY, (sz + ez) / 2);
    if (ht && ht.visible) {
      this.handlePos.height = ht;
      this.polygon(this.hG,
        `${ht.x},${ht.y - 8} ${ht.x + 7},${ht.y + 5} ${ht.x - 7},${ht.y + 5}`,
        "#34d399", "#0b0d12", 1, { handle: "height" });
    }

    // Elevation grip: orange square at the base midpoint, offset further on
    // the move-grip side to avoid stacking.
    const evX = mx + nx * -(DIM_OFFSET_PX + 30);
    const evY = my + ny * -(DIM_OFFSET_PX + 30);
    const ev = { x: evX, y: evY, visible: s.visible && e.visible };
    this.handlePos.elev = ev;
    this.polygon(this.hG,
      `${evX - 6},${evY - 6} ${evX + 6},${evY - 6} ${evX + 6},${evY + 6} ${evX - 6},${evY + 6}`,
      "#fb923c", "#0b0d12", 1, { handle: "elevation" });

    const ao = 15;
    for (const sign of [1, -1]) {
      const tipX = mx + nx * (ao - 7) * sign;
      const tipY = my + ny * (ao - 7) * sign;
      const b1x = mx + nx * (ao + 5) * sign + ux * 5;
      const b1y = my + ny * (ao + 5) * sign + uy * 5;
      const b2x = mx + nx * (ao + 5) * sign - ux * 5;
      const b2y = my + ny * (ao + 5) * sign - uy * 5;
      this.polygon(this.hG, `${tipX},${tipY} ${b1x},${b1y} ${b2x},${b2y}`,
        "#38bdf8", "#0b0d12", 1, { flip: "1" });
    }

    const lockedFill = this.drag?.axisLocked ? "#f59e0b" : "#2563eb";
    this.circle(this.hG, s.x, s.y, HANDLE_RADIUS_PX, lockedFill, "#ffffff", 2, { handle: "start" });
    this.circle(this.hG, e.x, e.y, HANDLE_RADIUS_PX, lockedFill, "#ffffff", 2, { handle: "end" });
    this.circle(this.hG, s.x, s.y, HANDLE_RADIUS_PX * 0.42, "#bae6fd", "none", 0, {});
    this.circle(this.hG, e.x, e.y, HANDLE_RADIUS_PX * 0.42, "#bae6fd", "none", 0, {});

    if (this.drag) {
      const length = Math.hypot(ex - sx, ez - sz);
      const text = units.formatLength(length, { precision: 0 });
      const w1x = s.x + nx * DIM_OFFSET_PX;
      const w1y = s.y + ny * DIM_OFFSET_PX;
      const w2x = e.x + nx * DIM_OFFSET_PX;
      const w2y = e.y + ny * DIM_OFFSET_PX;
      this.line(this.dimG, s.x, s.y, w1x, w1y, "#2563eb", 1, null, 0.6);
      this.line(this.dimG, e.x, e.y, w2x, w2y, "#2563eb", 1, null, 0.6);
      this.line(this.dimG, w1x, w1y, w2x, w2y, "#2563eb", 1, null, 1);
      for (const h of [[w1x, w1y], [w2x, w2y]] as Array<[number, number]>) {
        this.line(this.dimG,
          h[0] - ux * 4 - nx * 4, h[1] - uy * 4 - ny * 4,
          h[0] + ux * 4 + nx * 4, h[1] + uy * 4 + ny * 4,
          "#2563eb", 1.2, null, 1);
      }
      const tw = text.length * 7.2 + 12;
      const tcx = (w1x + w2x) / 2;
      const tcy = (w1y + w2y) / 2;
      this.rect(this.dimG, tcx - tw / 2, tcy - 10, tw, 20, 4, "#f8fafc", "#2563eb", 1);
      this.text(this.dimG, tcx, tcy + 4, text, "#1e3a8a", 12, "600");

      if (this.drag.snapTarget) {
        const sp = this.project(this.drag.snapTarget.x, y, this.drag.snapTarget.z);
        if (sp) this.rect(this.hG, sp.x - 6, sp.y - 6, 12, 12, 0, "#f59e0b", "#0b0d12", 1.5);
      }
    }
  }

  private line(parent: SVGGElement, x1: number, y1: number, x2: number, y2: number,
               stroke: string, width: number, dash: string | null, opacity: number): void {
    const l = document.createElementNS("http://www.w3.org/2000/svg", "line");
    l.setAttribute("x1", String(x1)); l.setAttribute("y1", String(y1));
    l.setAttribute("x2", String(x2)); l.setAttribute("y2", String(y2));
    l.setAttribute("stroke", stroke); l.setAttribute("stroke-width", String(width));
    if (dash) l.setAttribute("stroke-dasharray", dash);
    l.setAttribute("opacity", String(opacity));
    parent.appendChild(l);
  }
  private circle(parent: SVGGElement, cx: number, cy: number, r: number,
                 fill: string, stroke: string, sw: number, data: Record<string, string>): void {
    const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    c.setAttribute("cx", String(cx)); c.setAttribute("cy", String(cy));
    c.setAttribute("r", String(r)); c.setAttribute("fill", fill);
    if (stroke !== "none") { c.setAttribute("stroke", stroke); c.setAttribute("stroke-width", String(sw)); }
    for (const [k, v] of Object.entries(data)) c.setAttribute(`data-${k}`, v);
    parent.appendChild(c);
  }
  private polygon(parent: SVGGElement, points: string, fill: string,
                  stroke: string, sw: number, data: Record<string, string>): void {
    const p = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
    p.setAttribute("points", points);
    p.setAttribute("fill", fill);
    if (stroke !== "none") { p.setAttribute("stroke", stroke); p.setAttribute("stroke-width", String(sw)); }
    for (const [k, v] of Object.entries(data)) p.setAttribute(`data-${k}`, v);
    parent.appendChild(p);
  }
  private rect(parent: SVGGElement, x: number, y: number, w: number, h: number, r: number,
               fill: string, stroke: string, sw: number): void {
    const rc = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rc.setAttribute("x", String(x)); rc.setAttribute("y", String(y));
    rc.setAttribute("width", String(w)); rc.setAttribute("height", String(h));
    if (r > 0) rc.setAttribute("rx", String(r));
    rc.setAttribute("fill", fill);
    if (stroke !== "none") { rc.setAttribute("stroke", stroke); rc.setAttribute("stroke-width", String(sw)); }
    parent.appendChild(rc);
  }
  private text(parent: SVGGElement, x: number, y: number, txt: string,
               fill: string, size: number, weight: string): void {
    const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
    t.setAttribute("x", String(x)); t.setAttribute("y", String(y));
    t.setAttribute("text-anchor", "middle");
    t.setAttribute("font-family", "ui-monospace, monospace");
    t.setAttribute("font-size", String(size));
    t.setAttribute("font-weight", weight);
    t.setAttribute("fill", fill);
    t.textContent = txt;
    parent.appendChild(t);
  }

  private hitTest(e: { clientX: number; clientY: number }): "start" | "end" | "flip" | "move" | "height" | "elevation" | null {
    const rect = ctx.rightHost.getBoundingClientRect();
    // A stale viewBox scales everything the overlay draws, so the handles sit
    // somewhere other than where handlePos says they are. Re-render against the
    // live rect first: the drawing, the hit area and the drag all then agree.
    const wantBox = `0 0 ${rect.width} ${rect.height}`;
    if (this.svg && this.svg.getAttribute("viewBox") !== wantBox) this.render();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const { start, end, mid, move, height, elev } = this.handlePos;
    const d = (a: ScreenPt | null) => a ? Math.hypot(px - a.x, py - a.y) : Infinity;
    const ds = d(start);
    const de = d(end);
    const dm = d(mid);
    const dmv = d(move);
    const dh = d(height);
    const dev = d(elev);
    if (dh <= HANDLE_HIT_RADIUS_PX) return "height";
    if (dmv <= HANDLE_HIT_RADIUS_PX) return "move";
    if (dev <= HANDLE_HIT_RADIUS_PX) return "elevation";
    if (ds <= HANDLE_HIT_RADIUS_PX && ds <= de) return "start";
    if (de <= HANDLE_HIT_RADIUS_PX) return "end";
    if (dm <= FLIP_HIT_RADIUS_PX) return "flip";
    return null;
  }

  private handle = (g: Gesture): boolean => {
    try {
      const dbg = (globalThis as any).__whDebug || ((globalThis as any).__whDebug = []);
      if (dbg.length < 40) dbg.push({ kind: g.kind, x: Math.round((g as any).event?.clientX ?? -1), y: Math.round((g as any).event?.clientY ?? -1),
        hit: g.kind === "drag-start" ? this.hitTest(g.event) : null,
        hp: this.handlePos.end ? { x: Math.round(this.handlePos.end.x), y: Math.round(this.handlePos.end.y) } : null,
        dragging: !!this.drag, which: this.drag?.which ?? null });
    } catch { /* */ }
    if (this.drag) {
      if (g.kind === "drag-move") { this.updateDrag(g.event); return true; }
      if (g.kind === "drag-end") { this.commitDrag(); return true; }
      if (g.kind === "click") { return true; }
    }
    if (g.kind === "drag-start" && g.button === 0) {
      const hit = this.hitTest(g.event);
      if (hit === "start" || hit === "end") return this.startDrag(hit, g.event);
      if (hit === "move" || hit === "height" || hit === "elevation") return this.startDrag(hit, g.event);
      if (hit === "flip") {
        const w = this.activeWall();
        if (w) { this.flipWall(w); return true; }
      }
      return false;
    }
    if (g.kind === "click" && g.button === 0) {
      const hit = this.hitTest(g.event);
      if (hit === "flip") {
        const w = this.activeWall();
        if (w) { this.flipWall(w); return true; }
      }
      return false;
    }
    return false;
  };

  private startDrag(which: "start" | "end" | "move" | "height" | "elevation", e: PointerEvent): boolean {
    const w = this.activeWall();
    if (!w) return false;
    const p = w.el.params;
    if (!p.start || !p.end) return false;
    const groundY = which === "end" ? (p.endElevation ?? p.elevation) : p.elevation;
    const rect = ctx.rightHost.getBoundingClientRect();
    const pointerY = e.clientY - rect.top;
    const mid = { x: (p.start[0] + p.end[0]) / 2, z: (p.start[1] + p.end[1]) / 2 };
    const isEndpoint = which === "start" || which === "end";
    const cur = which === "start"
      ? { x: p.start[0], z: p.start[1] }
      : which === "end"
        ? { x: p.end[0], z: p.end[1] }
        : mid;
    const fixed = which === "start"
      ? { x: p.end[0], z: p.end[1] }
      : { x: p.start[0], z: p.start[1] };
    this.drag = {
      wallId: w.id,
      which,
      baseline: JSON.parse(JSON.stringify(p)) as AuthoredElement["params"],
      groundY,
      currentWorld: cur,
      snapTarget: null,
      axis: isEndpoint ? makeAxisLock(fixed, cur) : null,
      axisLocked: false,
      startPointerY: pointerY,
      startScalar: which === "height" ? Number(p.height) || 0
        : which === "elevation" ? Number(p.elevation) || 0
        : undefined,
      originalMid: mid,
    };
    // Numeric entry during overlay drags too: typed distance constrains
    // planar grips via groundPoint → accuDraw.constrain.
    if (isEndpoint || which === "move") {
      try { accuDraw.begin(new THREE.Vector3(cur.x, groundY, cur.z)); } catch { /* */ }
    }
    this.updateDrag(e);
    return true;
  }

  private groundPoint(e: PointerEvent): { x: number; z: number } | null {
    const cam = ctx.world.camera.three;
    const rect = ctx.rightHost.getBoundingClientRect();
    if (rect.width < 1) return null;
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, cam);
    const y = this.drag?.groundY ?? 0;
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(plane, hit)) return null;
    // Typed-distance precision (AccuDraw): digits typed during the drag pin
    // the planar point at exactly that distance from the drag origin.
    try {
      if (accuDraw.isActive()) return { x: accuDraw.constrain(hit).x, z: accuDraw.constrain(hit).z };
    } catch { /* */ }
    return { x: hit.x, z: hit.z };
  }

  private findSnap(px: number, pz: number): { x: number; z: number } | null {
    const auth: any = (ctx.features as any).authoring;
    const cam = ctx.world.camera.three;
    const rect = ctx.rightHost.getBoundingClientRect();
    const y = this.drag?.groundY ?? 0;
    const project = (x: number, z: number) => {
      const v = new THREE.Vector3(x, y, z).project(cam);
      return { x: (v.x * 0.5 + 0.5) * rect.width, y: (-v.y * 0.5 + 0.5) * rect.height };
    };
    const pointer = project(px, pz);
    let best: { x: number; z: number; d: number } | null = null;
    const els: AuthoredElement[] = auth?.getElements?.() ?? [];
    const selfId = this.drag?.wallId;
    for (const el of els) {
      if (el.id === selfId) continue;
      if (!el.params.start || !el.params.end) continue;
      for (const pt of [el.params.start, el.params.end]) {
        const sp = project(pt[0], pt[1]);
        const d = Math.hypot(sp.x - pointer.x, sp.y - pointer.y);
        if (d < SNAP_SCREEN_TOL_PX && (!best || d < best.d)) {
          best = { x: pt[0], z: pt[1], d };
        }
      }
    }
    return best ? { x: best.x, z: best.z } : null;
  }

  /** All endpoints of other authored elements — collinear snap candidates. */
  private endpointCandidates(): XZ[] {
    const auth: any = (ctx.features as any).authoring;
    const els: AuthoredElement[] = auth?.getElements?.() ?? [];
    const selfId = this.drag?.wallId;
    const out: XZ[] = [];
    for (const el of els) {
      if (el.id === selfId) continue;
      if (!el.params.start || !el.params.end) continue;
      out.push({ x: el.params.start[0], z: el.params.start[1] });
      out.push({ x: el.params.end[0], z: el.params.end[1] });
    }
    return out;
  }

  /** World-units per screen pixel at a point — sizes the collinear snap tolerance. */
  private axisTolWorld(x: number, z: number): number {
    const fallback = SNAP_SCREEN_TOL_PX * 0.01;
    const axis = this.drag?.axis;
    if (!axis) return fallback;
    const y = this.drag?.groundY ?? 0;
    const a = this.project(x, y, z);
    const b = this.project(x - axis.dz, y, z + axis.dx); // 1 world unit perpendicular
    if (!a || !b) return fallback;
    const pxPerUnit = Math.hypot(b.x - a.x, b.y - a.y);
    if (!isFinite(pxPerUnit) || pxPerUnit < 1e-6) return fallback;
    return SNAP_SCREEN_TOL_PX / pxPerUnit;
  }

  /** World-units per screen pixel at a world point — vertical grip scaling. */
  private worldPerPixelAt(y: number, x: number, z: number): number {
    try {
      const cam: any = ctx.world.camera.three;
      const h = ctx.rightHost.clientHeight || 800;
      if (cam.isOrthographicCamera) {
        return Math.abs((cam.top - cam.bottom) / (cam.zoom || 1)) / h;
      }
      const fovY = THREE.MathUtils.degToRad(cam.fov ?? 60);
      const dist = Math.max(0.1, cam.position.distanceTo(new THREE.Vector3(x, y, z)));
      return (2 * dist * Math.tan(fovY / 2)) / h;
    } catch { return 0.01; }
  }

  private updateDrag(e: PointerEvent): void {
    if (!this.drag) return;
    const auth: any = (ctx.features as any).authoring;
    const el: AuthoredElement | null = auth?.getElementById?.(this.drag.wallId) ?? null;
    if (!el) return;
    const p = el.params;
    if (!p.start || !p.end) return;
    const rect = ctx.rightHost.getBoundingClientRect();
    const pointerY = e.clientY - rect.top;

    // Vertical grips — height / elevation: pointer-Y delta × world-per-pixel,
    // up = taller/higher. Parametric: createMesh regenerates from height.
    if (this.drag.which === "height" || this.drag.which === "elevation") {
      if (this.drag.startPointerY === undefined) this.drag.startPointerY = pointerY;
      const wpp = this.worldPerPixelAt(
        p.elevation + (Number(p.height) || 0) / 2,
        (p.start[0] + p.end[0]) / 2,
        (p.start[1] + p.end[1]) / 2,
      );
      const delta = (this.drag.startPointerY - pointerY) * wpp;
      if (this.drag.which === "height") {
        p.height = Math.max(MIN_WALL_HEIGHT, (this.drag.startScalar ?? 0) + delta);
      } else {
        p.elevation = (this.drag.startScalar ?? 0) + delta;
      }
      auth?.rebuildAuthored?.();
      this.schedule();
      return;
    }

    const g = this.groundPoint(e);
    if (!g) return;
    // Shift = perpendicular lock — the endpoint slides along the element's own
    // axis only, so the element gets longer/shorter without drifting sideways.
    const axis = this.drag.axis;
    const shiftLock = !!e.shiftKey && !!axis;
    this.drag.axisLocked = shiftLock;
    if (shiftLock && axis) {
      const proj = projectOnAxis(axis, g);
      let target: XZ = { x: proj.x, z: proj.z };
      const hit = snapAlongAxis(axis, proj.t, this.endpointCandidates(), this.axisTolWorld(target.x, target.z));
      if (hit) target = hit;
      this.drag.snapTarget = hit;
      this.drag.currentWorld = target;
    } else {
      const snap = this.findSnap(g.x, g.z);
      if (snap) {
        this.drag.snapTarget = snap;
        this.drag.currentWorld = snap;
      } else {
        this.drag.snapTarget = null;
        this.drag.currentWorld = g;
      }
    }

    // Move grip — translate both endpoints from the pre-drag baseline so the
    // edit is idempotent per frame (re-planned from the baseline, not stacked).
    if (this.drag.which === "move" && this.drag.originalMid) {
      const dx = this.drag.currentWorld.x - this.drag.originalMid.x;
      const dz = this.drag.currentWorld.z - this.drag.originalMid.z;
      const b = this.drag.baseline;
      if (!Number.isFinite(dx) || !Number.isFinite(dz)) return;
      if (b.start) p.start = [b.start[0] + dx, b.start[1] + dz];
      if (b.end) p.end = [b.end[0] + dx, b.end[1] + dz];
      auth?.rebuildAuthored?.();
      this.schedule();
      return;
    }

    // An MEP run's endpoint is dragged through the stretch planner, never by
    // writing params.end here: the planner re-derives the moved end from the
    // run's original gradient (so a 2% fall stays 2%) and moves the fittings
    // and neighbouring runs attached to that end. Planning from the pre-drag
    // baseline each frame keeps it idempotent instead of compounding.
    try { ((globalThis as any).__whDebug ||= []).push({ kind: "updateDrag", which: this.drag.which, world: this.drag.currentWorld, hasStretch: !!(this.applyStretch ?? auth?.applyMepStretchPlan) }); } catch { /* */ }
    const stretch = this.applyStretch ?? auth?.applyMepStretchPlan;
    if ((this.drag.which === "start" || this.drag.which === "end") && stretch) {
      const b = this.drag.baseline;
      if (b.start) p.start = [b.start[0], b.start[1]];
      if (b.end) p.end = [b.end[0], b.end[1]];
      p.elevation = b.elevation;
      if (b.endElevation != null) p.endElevation = b.endElevation;
      const nx = this.drag.currentWorld.x, nz = this.drag.currentWorld.z;
      // The planner re-derives the moved end's elevation and moves the fittings;
      // the endpoint itself is still this drag's to write.
      if (this.drag.which === "start") p.start = [nx, nz]; else p.end = [nx, nz];
      const next = this.drag.which === "start" ? { start: [nx, nz] } : { end: [nx, nz] };
      const touched: string[] = stretch(el.id, next) ?? [];
      if (touched.length) {
        auth?.rebuildAuthored?.();
        this.schedule();
        return;
      }
    }
    if (this.drag.which === "start") {
      p.start = [this.drag.currentWorld.x, this.drag.currentWorld.z];
    } else {
      p.end = [this.drag.currentWorld.x, this.drag.currentWorld.z];
    }
    auth?.rebuildAuthored?.();
    this.schedule();
  }

  private commitDrag(): void {
    const d = this.drag;
    this.drag = null;
    try { accuDraw.end(); } catch { /* */ }
    if (!d) return;
    const auth: any = (ctx.features as any).authoring;
    const el: AuthoredElement | null = auth?.getElementById?.(d.wallId) ?? null;
    if (!el) return;
    const after = JSON.parse(JSON.stringify(el.params)) as AuthoredElement["params"];
    if (JSON.stringify(after) === JSON.stringify(d.baseline)) { this.schedule(); return; }
    // IFC metadata sync: mark changed param keys in the source archive.
    if (el.sourceArchive) {
      try {
        for (const k of Object.keys(after)) {
          if (JSON.stringify((d.baseline as any)[k]) !== JSON.stringify((after as any)[k])) {
            markNativeDimensionModified(el.sourceArchive, k);
          }
        }
      } catch (err) {
        console.warn("[wall-handles] source-archive sync failed", el.id, err);
      }
    }
    el.params = JSON.parse(JSON.stringify(d.baseline));
    auth?.rebuildAuthored?.();
    const apply = (params: AuthoredElement["params"]) => {
      const live: AuthoredElement | null = auth?.getElementById?.(d.wallId) ?? null;
      if (!live) return;
      live.params = JSON.parse(JSON.stringify(params));
      auth?.rebuildAuthored?.();
      try { auth?.migrateMepFittingRadii?.(); } catch { /* */ }
      try { (ctx.features as any).projects?.markDirty?.(); } catch { /* */ }
      try { auth?.notifyAuthoringChange?.(); } catch { /* */ }
    };
    const label = d.which === "move" ? "Move " + el.name
      : d.which === "height" ? "Resize height " + el.name
      : d.which === "elevation" ? "Set elevation " + el.name
      : "Stretch " + el.name;
    history.push({
      label,
      apply: () => apply(after),
      revert: () => apply(d.baseline),
    });
    apply(after);
    notify("success", label);
    this.schedule();
  }

  private flipWall(w: ActiveWall): void {
    const p = w.el.params;
    if (!p.start || !p.end) return;
    const before = JSON.parse(JSON.stringify(p)) as AuthoredElement["params"];
    const after = JSON.parse(JSON.stringify(p)) as AuthoredElement["params"];
    const tmp = after.start!;
    after.start = after.end!;
    after.end = tmp;
    const auth: any = (ctx.features as any).authoring;
    const apply = (params: AuthoredElement["params"]) => {
      const live: AuthoredElement | null = auth?.getElementById?.(w.id) ?? null;
      if (!live) return;
      live.params = JSON.parse(JSON.stringify(params));
      auth?.rebuildAuthored?.();
      try { (ctx.features as any).projects?.markDirty?.(); } catch { /* */ }
    };
    history.push({
      label: "Flip " + w.el.name,
      apply: () => apply(after),
      revert: () => apply(before),
    });
    apply(after);
    notify("success", "Flipped " + w.el.name);
    this.schedule();
  }
}

export const wallHandles = new WallHandlesManager();

export function setupWallHandles(): void {
  wallHandles.init();
  (ctx.features as any).wallHandles = {
    destroy: () => wallHandles.destroy(),
  };
  console.log("[wall-handles] setup complete");
}
