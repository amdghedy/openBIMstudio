/**
 * Command Center - clear, grouped UI for every registered BIM command.
 *
 * Dockable panel (top-left of viewport) with sections:
 *   Architecture - Modify - View - Project - Coordinate
 *
 * Every button maps to a real function; disabled state when a dependency
 * is missing. Opens via toolbar, Ctrl+Shift+R, or command palette.
 */

import { promptLine } from "./form-modal";
import { ctx } from "../core/context";

type Any = Record<string, any>;

let panel: HTMLDivElement | null = null;
let styleOk = false;
let visible = false;

function installCss(): void {
  if (styleOk) return;
  styleOk = true;
  const s = document.createElement("style");
  s.textContent = `
#obs-bim-cc {
  position: fixed; top: 100px; left: 16px; width: 300px;
  max-height: calc(100vh - 160px); overflow: auto; z-index: 8600;
  background: linear-gradient(180deg, #1a1d27 0%, #12141c 100%);
  border: 1px solid #2a2e3a; border-radius: 12px;
  box-shadow: 0 16px 48px rgba(0,0,0,.55), 0 0 0 1px rgba(56,189,248,.08);
  color: #e8eaf0; font: 12px/1.4 Inter, system-ui, sans-serif;
  display: none; user-select: none;
}
#obs-bim-cc.is-open { display: flex; flex-direction: column; }
#obs-bim-cc .rcc-hdr {
  display: flex; align-items: center; gap: 8px;
  padding: 11px 12px; border-bottom: 1px solid #1e2029;
  background: #181a23; cursor: grab; border-radius: 12px 12px 0 0;
}
#obs-bim-cc .rcc-hdr b {
  flex: 1; font-size: 13px; letter-spacing: -.01em;
  background: linear-gradient(90deg, #e8eaf0, #7dd3fc);
  -webkit-background-clip: text; background-clip: text; color: transparent;
}
#obs-bim-cc .rcc-close {
  width: 26px; height: 26px; border-radius: 6px; border: 1px solid #2a2e3a;
  background: transparent; color: #94a3b8; cursor: pointer; font-size: 14px;
}
#obs-bim-cc .rcc-close:hover { background: #232633; color: #f8fafc; }
#obs-bim-cc .rcc-body { padding: 8px 10px 12px; overflow: auto; }
#obs-bim-cc .rcc-sec {
  margin-bottom: 10px; border: 1px solid #1e2029; border-radius: 8px;
  background: #0e1017; overflow: hidden;
}
#obs-bim-cc .rcc-sec-title {
  padding: 6px 10px; font: 700 9px/1 Inter, system-ui;
  letter-spacing: .7px; text-transform: uppercase; color: #6b7280;
  background: #151820; border-bottom: 1px solid #1e2029;
}
#obs-bim-cc .rcc-grid {
  display: grid; grid-template-columns: 1fr 1fr; gap: 4px; padding: 6px;
}
#obs-bim-cc .rcc-btn {
  display: flex; flex-direction: column; align-items: flex-start; gap: 2px;
  padding: 7px 8px; border-radius: 6px; border: 1px solid transparent;
  background: transparent; color: #cbd5e1; cursor: pointer; text-align: start;
  font: 600 11px/1.2 Inter, system-ui; transition: background .1s, border-color .1s;
}
#obs-bim-cc .rcc-btn:hover {
  background: #232633; border-color: #343847; color: #f1f5f9;
}
#obs-bim-cc .rcc-btn:active { transform: scale(.98); }
#obs-bim-cc .rcc-btn[disabled] {
  opacity: .4; cursor: not-allowed; transform: none;
}
#obs-bim-cc .rcc-btn small {
  font: 400 9px/1.2 Inter, system-ui; color: #6b7280; font-weight: 400;
}
#obs-bim-cc .rcc-btn:hover small { color: #94a3b8; }
#obs-bim-cc .rcc-status {
  margin: 0 10px 10px; padding: 7px 9px; border-radius: 6px;
  background: rgba(56,189,248,.08); border: 1px solid rgba(56,189,248,.2);
  color: #7dd3fc; font: 500 10.5px/1.35 Inter, system-ui;
}
#obs-bim-cc .rcc-kbd {
  display: inline-block; padding: 0 4px; margin-inline-start: 4px;
  border: 1px solid #343847; border-radius: 3px; background: #1a1d28;
  font: 9px ui-monospace, monospace; color: #94a3b8;
}
`;
  document.head.appendChild(s);
}

function toast(msg: string, kind: "info" | "success" | "warn" | "error" = "info"): void {
  try {
    window.dispatchEvent(
      new CustomEvent("obs-toast", { detail: { kind, message: msg, timeout: 2000 } }),
    );
  } catch {
    console.log(`[rcc] ${kind}: ${msg}`);
  }
}

function selIds(): string[] {
  try {
    const sel = ((window as Any).__OBS_CTX__?.features?.selection) as Any;
    return sel?.getSelectedIds?.() ?? [];
  } catch {
    return [];
  }
}

type Action = () => void | Promise<void>;

function btn(label: string, hint: string, action: Action, enabled = true): HTMLButtonElement {
  const b = document.createElement("button");
  b.className = "rcc-btn";
  b.innerHTML = `${label}<small>${hint}</small>`;
  b.disabled = !enabled;
  b.onclick = async (e) => {
    e.stopPropagation();
    if (b.disabled) return;
    b.disabled = true;
    try {
      await action();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      b.disabled = !enabled;
    }
  };
  return b;
}

function section(title: string, buttons: HTMLButtonElement[]): HTMLDivElement {
  const sec = document.createElement("div");
  sec.className = "rcc-sec";
  const t = document.createElement("div");
  t.className = "rcc-sec-title";
  t.textContent = title;
  const grid = document.createElement("div");
  grid.className = "rcc-grid";
  for (const b of buttons) grid.appendChild(b);
  sec.append(t, grid);
  return sec;
}

function has(globalName: string): boolean {
  return !!(window as Any)[globalName];
}

function buildBody(host: HTMLElement): void {
  host.innerHTML = "";

  const status = document.createElement("div");
  status.className = "rcc-status";
  const ready: string[] = [];
  if (!!(ctx.features as Any).stairs) ready.push("Stairs");
  if (!!(ctx.features as Any).railings) ready.push("Railings");
  if ((ctx.features as Any).curtainWall) ready.push("Curtain");
  if (!!(ctx.features as Any).rooms) ready.push("Rooms");
  if (!!(ctx.features as Any).phases) ready.push("Phases");
  if ((ctx.features as any).visibility) ready.push("Visibility");
  if (!!(ctx.features as Any).align) ready.push("Align");
  status.textContent = ready.length
    ? `Ready: ${ready.join(" - ")}`
    : "Modules still loading... open again in a moment.";
  host.appendChild(status);

  // Architecture
  host.appendChild(
    section("Architecture", [
      btn("Straight Stair", "Parametric run", async () => {
        await (ctx.features as any).bimCompatibility?.placeStair?.("straight");
      }, !!(ctx.features as Any).stairs || !!(ctx.features as any).bimCompatibility),
      btn("L-Stair", "Landing turn", async () => {
        await (ctx.features as any).bimCompatibility?.placeStair?.("l-shape");
      }, !!(ctx.features as Any).stairs || !!(ctx.features as any).bimCompatibility),
      btn("U-Stair", "Switchback", async () => {
        await (ctx.features as any).bimCompatibility?.placeStair?.("u-shape");
      }, !!(ctx.features as Any).stairs || !!(ctx.features as any).bimCompatibility),
      btn("Railing", "Path + balusters", async () => {
        await (ctx.features as any).bimCompatibility?.placeRailing?.();
      }, !!(ctx.features as Any).railings || !!(ctx.features as any).bimCompatibility),
      btn("Curtain Wall", "Mullions + panels", async () => {
        await (ctx.features as any).bimCompatibility?.placeCurtainWall?.();
      }, !!(ctx.features as any).curtainWall || !!(ctx.features as any).bimCompatibility),
      btn("Parametric Fam", "Ctrl+Shift+F", () => {
        (ctx.features as any).paramFamilyPanel?.toggle?.();
      }, true),
      btn("Create Room", "Sample boundary", () => {
        const r = (ctx.features as Any).rooms?.createRoom?.({
          name: "Room",
          boundary: [
            { x: 0, z: 0 },
            { x: 4, z: 0 },
            { x: 4, z: 3 },
            { x: 0, z: 3 },
          ],
        });
        toast(r ? `Room ${r.number} - ${r.area.toFixed(1)} m-` : "Rooms not ready", r ? "success" : "warn");
      }, !!(ctx.features as Any).rooms),
    ]),
  );

  // Modify
  host.appendChild(
    section("Modify", [
      btn("Align X", "Min edge - X", () => {
        const n = (ctx.features as Any).align?.alignSelection?.("x", "min") ?? 0;
        toast(n ? `Aligned ${n}` : "Select elements first", n ? "success" : "info");
      }, !!(ctx.features as Any).align),
      btn("Align Z", "Min edge - Z", () => {
        const n = (ctx.features as Any).align?.alignSelection?.("z", "min") ?? 0;
        toast(n ? `Aligned ${n}` : "Select elements first", n ? "success" : "info");
      }, !!(ctx.features as Any).align),
      btn("Distribute X", "Even spacing", () => {
        const n = (ctx.features as Any).align?.distributeSelection?.("x") ?? 0;
        toast(n ? `Distributed ${n}` : "Need 3+ selected", n ? "success" : "info");
      }, !!(ctx.features as Any).align),
      btn("Match Props", "Pick source", () => {
        (ctx.features as any).bimCompatibility?.matchPropertiesPickSource?.();
      }, !!(ctx.features as any).bimCompatibility),
      btn("Paint Props", "Apply to selection", () => {
        const n = (ctx.features as any).bimCompatibility?.matchPropertiesApply?.() ?? 0;
        toast(n ? `Painted ${n}` : "Pick source first", n ? "success" : "info");
      }, !!(ctx.features as any).bimCompatibility),
      btn("Create Group", "From selection", () => {
        const ids = selIds();
        if (!ids.length) {
          toast("Select elements to group", "info");
          return;
        }
        void promptLine("Create group", "Group name:", "Group").then((name) => {
          if (name == null) return;
          const g = (ctx.features as Any).groups?.createFromSelection?.(name, ids, true);
          toast(g ? `Group "${name}" created` : "Groups not ready", g ? "success" : "warn");
        });
      }, !!(ctx.features as Any).groups),
      btn("Create Similar", "Same type tool", () => {
        (ctx.features as any).bimCompatibility?.createSimilar?.();
      }, true),
    ]),
  );

  // View
  host.appendChild(
    section("View", [
      btn("Hide", "Temp hide selected", () => {
        const ids = selIds();
        (ctx.features as any).visibility?.hideElements?.(ids);
        toast(ids.length ? `Hidden ${ids.length}` : "Nothing selected", ids.length ? "info" : "info");
      }, !!(ctx.features as any).visibility),
      btn("Isolate", "Temp isolate", () => {
        const ids = selIds();
        (ctx.features as any).visibility?.isolateElements?.(ids);
        toast(ids.length ? `Isolated ${ids.length}` : "Nothing selected", "info");
      }, !!(ctx.features as any).visibility),
      btn("Reset Vis", "Clear temp hide", () => {
        (ctx.features as any).visibility?.resetTemporary?.();
        toast("Visibility reset", "success");
      }, !!(ctx.features as any).visibility),
      btn("Work Plane XY", "Floor plane", () => {
        (ctx.features as Any).refPlanes?.setActiveWorkPlane?.("rp-xy");
        toast("Work plane: Floor (XY)", "success");
      }, !!(ctx.features as Any).refPlanes),
      btn("Work Plane XZ", "Front plane", () => {
        (ctx.features as Any).refPlanes?.setActiveWorkPlane?.("rp-xz");
        toast("Work plane: Front (XZ)", "success");
      }, !!(ctx.features as Any).refPlanes),
      btn("2D Draft", "Toggle overlay", () => {
        const d = (ctx.features as Any).drafting2D;
        if (!d) {
          toast("Drafting not ready", "warn");
          return;
        }
        const on = !!d.getTool?.();
        d.setTool(on ? null : "line");
        toast(on ? "Draft off" : "Draft on - draw lines", "info");
      }, true),
      btn("Mouse & Keys", "BIM map - Ctrl+/", () => {
        const h = (ctx.features as any).bimInput;
        if (h?.toggleHelp) h.toggleHelp();
        else toast("Input help loading...", "info");
      }, true),
    ]),
  );

  // Drawing
  host.appendChild(
    section("Drawing / Drafting", [
      btn("Drawing Panel", "Ctrl+Shift+D", () => {
        const c = (ctx.features as Any).cad;
        if (c?.toggle) c.toggle();
        else toast("Drawing loading...", "info");
      }, true),
      btn("Line", "L", () => {
        (ctx.features as Any).cad?.open?.();
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", bubbles: true }));
      }, true),
      btn("Polyline", "PL - Enter ends", () => {
        const c = (ctx.features as Any).cad;
        c?.open?.();
        // set tool via engine
        try {
          const eng = c?.engine;
          eng?.setTool?.("polyline");
          toast("PLINE - click points, Enter to finish", "info");
        } catch { /* */ }
      }, true),
      btn("Circle", "CC", () => {
        const c = (ctx.features as Any).cad;
        c?.open?.();
        c?.engine?.setTool?.("circle");
        toast("CIRCLE", "info");
      }, true),
      btn("Ortho", "F8", () => {
        const on = (ctx.features as Any).cad?.engine?.toggleOrtho?.();
        toast(on ? "ORTHO on" : "ORTHO off", "info");
      }, true),
      btn("3D Ortho", "VO", () => {
        (ctx.features as Any).selPivot?.toggleOrtho?.();
      }, true),
      btn("Zoom Sel", "ZO", () => {
        void (ctx.features as Any).selPivot?.zoomToSelection?.();
      }, true),
      btn("Zoom +", "+", () => {
        (ctx.features as Any).selPivot?.zoomIn?.();
      }, true),
      btn("Zoom -", "-", () => {
        (ctx.features as Any).selPivot?.zoomOut?.();
      }, true),
      btn("Grid", "F7", () => {
        const on = (ctx.features as Any).cad?.engine?.toggleGrid?.();
        toast(on ? "GRID on" : "GRID off", "info");
      }, true),
      btn("Drawings DXF", "Ctrl+Shift+G", () => {
        (ctx.features as Any).drawingsPanel?.toggle?.();
      }, true),
      btn("Export DXF", "Drawing - file", () => {
        (ctx.features as Any).drawings?.exportCadAsDxf?.();
      }, true),
    ]),
  );

  // Project panels
  host.appendChild(
    section("Project panels", [
      btn("Rooms & Areas", "Open panel", () => {
        window.dispatchEvent(new CustomEvent("obs-open-panel", { detail: { id: "rooms" } }));
      }, !!(ctx.features as Any).rooms),
      btn("Phasing", "Open panel", () => {
        window.dispatchEvent(new CustomEvent("obs-open-panel", { detail: { id: "phases" } }));
      }, !!(ctx.features as Any).phases),
      btn("Design Options", "Open panel", () => {
        window.dispatchEvent(new CustomEvent("obs-open-panel", { detail: { id: "design-options" } }));
      }, !!(ctx.features as Any).designOptions),
      btn("Model Groups", "Open panel", () => {
        window.dispatchEvent(new CustomEvent("obs-open-panel", { detail: { id: "groups" } }));
      }, !!(ctx.features as Any).groups),
      btn("Copy / Monitor", "Open panel", () => {
        window.dispatchEvent(new CustomEvent("obs-open-panel", { detail: { id: "copy-monitor" } }));
      }, !!(ctx.features as Any).copyMonitor),
      btn("Solve Hosts", "Openings + offsets", () => {
        const fn = (ctx.features as Any).constraintSolver?.solveAll;
        if (typeof fn !== "function") {
          toast("Solver not ready", "warn");
          return;
        }
        const n = Number(fn() ?? 0);
        toast(n ? `Solved ${n}` : "No changes", n ? "success" : "info");
      }, true),
    ]),
  );
}

function makeDraggable(el: HTMLElement, handle: HTMLElement): void {
  let dragging = false;
  let sx = 0, sy = 0, ox = 0, oy = 0;
  handle.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest("button")) return;
    dragging = true;
    sx = e.clientX;
    sy = e.clientY;
    const r = el.getBoundingClientRect();
    ox = r.left;
    oy = r.top;
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    el.style.left = `${ox + e.clientX - sx}px`;
    el.style.top = `${oy + e.clientY - sy}px`;
    el.style.right = "auto";
  });
  handle.addEventListener("pointerup", () => {
    dragging = false;
  });
}

export function openBimCommandCenter(): void {
  if (!panel) return;
  buildBody(panel.querySelector(".rcc-body") as HTMLElement);
  panel.classList.add("is-open");
  visible = true;
}

export function closeBimCommandCenter(): void {
  panel?.classList.remove("is-open");
  visible = false;
}

export function toggleBimCommandCenter(): void {
  if (visible) closeBimCommandCenter();
  else openBimCommandCenter();
}

export function setupBimCommandCenter(): void {
  if (panel) return;
  installCss();

  panel = document.createElement("div");
  panel.id = "obs-bim-cc";
  panel.innerHTML = `
    <div class="rcc-hdr">
      <b>Command Center</b>
      <button class="rcc-close" type="button" title="Close">-</button>
    </div>
    <div class="rcc-body"></div>
  `;
  document.body.appendChild(panel);

  const hdr = panel.querySelector(".rcc-hdr") as HTMLElement;
  makeDraggable(panel, hdr);
  panel.querySelector(".rcc-close")?.addEventListener("click", () => closeBimCommandCenter());

  // Keyboard: Ctrl+Shift+R
  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.shiftKey && (e.key === "R" || e.key === "r")) {
      const t = e.target as HTMLElement;
      if (t?.closest?.("input,textarea,[contenteditable]")) return;
      e.preventDefault();
      toggleBimCommandCenter();
    }
  });

  // Floating launcher — hidden by default (clean workspace startup).
  // Still reachable via Ctrl+Shift+R, ribbon, and command palette.
  const launch = document.createElement("button");
  launch.id = "obs-rcc-launch";
  launch.type = "button";
  launch.title = "Command Center (Ctrl+Shift+R)";
  launch.textContent = "RC";
  launch.style.cssText =
    "position:fixed;left:16px;bottom:52px;z-index:10002;width:40px;height:40px;" +
    "border-radius:10px;border:1px solid #38bdf8;background:rgba(56,189,248,.16);" +
    "color:#7dd3fc;font:700 12px Inter,system-ui;cursor:pointer;" +
    "box-shadow:0 4px 16px rgba(0,0,0,.35);display:none;";
  launch.onmouseenter = () => {
    launch.style.background = "rgba(56,189,248,.28)";
  };
  launch.onmouseleave = () => {
    launch.style.background = "rgba(56,189,248,.16)";
  };
  launch.onclick = () => toggleBimCommandCenter();
  document.body.appendChild(launch);

  // Palette command
  void (async () => {
    try {
      const cp: Any = await import("./command-palette");
      cp.registerCommand?.({
        id: "compatibility.commandCenter",
        label: "Command Center",
        category: "Panels",
        kbd: "Ctrl+Shift+R",
        run: () => toggleBimCommandCenter(),
      });
    } catch { /* */ }
  })();

  (ctx.features as any).bimCommandCenter = {
    open: openBimCommandCenter,
    close: closeBimCommandCenter,
    toggle: toggleBimCommandCenter,
  };

  console.log("[bim-command-center] ready - Ctrl+Shift+R or RC button");
}

