// legacy module-local state (formerly on window)
// eslint-disable-next-line no-unused-vars
let obsBIMCommandCenter: any;
// legacy module-local state (formerly on window)
// eslint-disable-next-line no-unused-vars
let obstabbedTabs: any;

/**
 * Unified Tab Bar - docks all floating tools into bottom tabbed ribbon.
 * Tabs: Home | Architecture | Modify | View | Drawing | Drawings | Families | Project
 */
import { ctx } from "../core/context";

type Any = Record<string, any>;

let installed = false;
let root: HTMLDivElement | null = null;
let activeTab = "home";

interface TabDef {
  id: string;
  label: string;
  buttons: Array<{ id: string; label: string; title?: string; run: () => void }>;
}

function hideFloaters(): void {
  const ids = [
    "obs-rc-launch",
    "obs-cad-launch",
    "obs-dwg-launch",
    "obs-param-launch",
    "obs-adv-toolbar",
  ];
  for (const id of ids) {
    const el = document.getElementById(id);
    if (el) {
      el.style.display = "none";
      el.setAttribute("data-tabbed-hidden", "1");
    }
  }
  // Hide any leftover floating tabbed launchers
  document.querySelectorAll("[id^=obs-][id$=-launch]").forEach((el) => {
    (el as HTMLElement).style.display = "none";
  });
}

function run(fn: () => void): void {
  try {
    fn();
  } catch (e) {
    console.warn("[tabbed-tabs]", e);
  }
}

function tabs(): TabDef[] {
  return [
    {
      id: "home",
      label: "Home",
      buttons: [
        {
          id: "cc",
          label: "Command Center",
          title: "Ctrl+Shift+R",
          run: () => obsBIMCommandCenter?.toggle?.(),
        },
        {
          id: "draft",
          label: "[D] 2D Draft",
          run: () => (ctx.features as Any)?.criticalGaps?.toggleDraft?.() ?? document.getElementById("obs-adv-draft")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "hosts",
          label: "[H] Hosts",
          run: () => document.getElementById("obs-adv-hosts")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "solve",
          label: "[S] Solve",
          run: () => document.getElementById("obs-adv-solve")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "help",
          label: "Mouse Map",
          title: "Ctrl+/",
          run: () => (ctx.features as any).bimInput?.showHelp?.(),
        },
      ],
    },
    {
      id: "arch",
      label: "Architecture",
      buttons: [
        {
          id: "stair",
          label: "Stair",
          run: () => document.getElementById("obs-adv-stair")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "rail",
          label: "Railing",
          run: () => document.getElementById("obs-adv-rail")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "cw",
          label: "[C] Curtain",
          run: () => document.getElementById("obs-adv-cw")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "room",
          label: "[R] Room",
          run: () => document.getElementById("obs-adv-room")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "rooms",
          label: "Rooms panel",
          run: () => document.getElementById("obs-adv-rooms-panel")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "fam",
          label: "Families",
          title: "Ctrl+Shift+F",
          run: () => (ctx.features as any).paramFamilyPanel?.toggle?.(),
        },
      ],
    },
    {
      id: "modify",
      label: "Modify",
      buttons: [
        {
          id: "align",
          label: "[A] Align",
          run: () => document.getElementById("obs-adv-align")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "match",
          label: "Match",
          run: () => document.getElementById("obs-adv-match")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "paint",
          label: "Paint",
          run: () => document.getElementById("obs-adv-match-apply")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "group",
          label: "Group",
          run: () => document.getElementById("obs-adv-group")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "hide",
          label: "Hide",
          run: () => document.getElementById("obs-adv-hide")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "iso",
          label: "Isolate",
          run: () => document.getElementById("obs-adv-iso")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "reset",
          label: "Reset Vis",
          run: () => document.getElementById("obs-adv-resetvis")?.dispatchEvent(new MouseEvent("click")),
        },
      ],
    },
    {
      id: "view",
      label: "View",
      buttons: [
        {
          id: "ortho3d",
          label: "3D Ortho",
          title: "VO",
          run: () => (ctx.features as Any).selPivot?.toggleOrtho?.(),
        },
        {
          id: "zoomsel",
          label: "Zoom Sel",
          title: "ZO",
          run: () => void (ctx.features as Any).selPivot?.zoomToSelection?.(),
        },
        {
          id: "zoomin",
          label: "Zoom +",
          run: () => (ctx.features as any).navCog?.zoomIn?.() ?? (ctx.features as Any).selPivot?.zoomIn?.(),
        },
        {
          id: "zoomout",
          label: "Zoom -",
          run: () => (ctx.features as any).navCog?.zoomOut?.() ?? (ctx.features as Any).selPivot?.zoomOut?.(),
        },
        {
          id: "lod",
          label: "[L] LOD",
          run: () => document.getElementById("obs-adv-lod")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "perf",
          label: "[P] Perf",
          run: () => document.getElementById("obs-adv-perf")?.dispatchEvent(new MouseEvent("click")),
        },
      ],
    },
    {
      id: "cad",
      label: "Drawing",
      buttons: [
        {
          id: "cadpanel",
          label: "Drawing Tools",
          title: "Ctrl+Shift+D",
          run: () => (ctx.features as Any).cad?.open?.() ?? (ctx.features as Any).cad?.toggle?.(),
        },
        {
          id: "line",
          label: "Line",
          run: () => (ctx.features as Any).cad?.setTool?.("line"),
        },
        {
          id: "pl",
          label: "PLine",
          run: () => (ctx.features as Any).cad?.setTool?.("polyline"),
        },
        {
          id: "trim",
          label: "Trim",
          run: () => (ctx.features as Any).cad?.setTool?.("trim"),
        },
        {
          id: "ext",
          label: "Extend",
          run: () => (ctx.features as Any).cad?.setTool?.("extend"),
        },
        {
          id: "fillet",
          label: "Fillet",
          run: () => (ctx.features as Any).cad?.setTool?.("fillet"),
        },
      ],
    },
    {
      id: "drawings",
      label: "Drawings",
      buttons: [
        {
          id: "dwg",
          label: "DXF / DWG",
          title: "Ctrl+Shift+G",
          run: () => (ctx.features as Any).drawingsPanel?.toggle?.(),
        },
        {
          id: "exportdxf",
          label: "Export DXF",
          run: () => (ctx.features as Any).drawings?.exportCadAsDxf?.(),
        },
        {
          id: "importdxf",
          label: "Import DXF",
          run: () => (ctx.features as Any).drawingsPanel?.open?.(),
        },
      ],
    },
    {
      id: "project",
      label: "Project",
      buttons: [
        {
          id: "phases",
          label: "Phases",
          run: () => document.getElementById("obs-adv-phases")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "opts",
          label: "Options",
          run: () => document.getElementById("obs-adv-opts")?.dispatchEvent(new MouseEvent("click")),
        },
        {
          id: "rooms2",
          label: "Rooms",
          run: () => document.getElementById("obs-adv-rooms-panel")?.dispatchEvent(new MouseEvent("click")),
        },
      ],
    },
  ];
}

function render(): void {
  if (!root) return;
  const list = tabs();
  const tabRow = list
    .map(
      (t) =>
        `<button type="button" class="pt-tab${t.id === activeTab ? " is-active" : ""}" data-tab="${t.id}">${t.label}</button>`,
    )
    .join("");
  const current = list.find((t) => t.id === activeTab) ?? list[0];
  const btns = current.buttons
    .map(
      (b) =>
        `<button type="button" class="pt-btn" data-run="${b.id}" title="${b.title ?? b.label}">${b.label}</button>`,
    )
    .join("");

  root.innerHTML = `
    <div class="pt-tabs">${tabRow}</div>
    <div class="pt-tools">${btns}</div>
  `;

  root.querySelectorAll("[data-tab]").forEach((el) => {
    el.addEventListener("click", () => {
      activeTab = (el as HTMLElement).getAttribute("data-tab") || "home";
      render();
    });
  });

  const map = new Map(current.buttons.map((b) => [b.id, b]));
  root.querySelectorAll("[data-run]").forEach((el) => {
    el.addEventListener("click", () => {
      const id = (el as HTMLElement).getAttribute("data-run") || "";
      const b = map.get(id);
      if (b) run(b.run);
    });
  });
}

function installStyle(): void {
  if (document.getElementById("obs-tabbed-tabs-style")) return;
  const s = document.createElement("style");
  s.id = "obs-tabbed-tabs-style";
  s.textContent = `
#obs-tabbed-tabs {
  position: fixed;
  left: 50%;
  bottom: 8px;
  transform: translateX(-50%);
  z-index: 10050;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  max-width: min(960px, calc(100vw - 24px));
  pointer-events: none;
}
#obs-tabbed-tabs .pt-tabs,
#obs-tabbed-tabs .pt-tools {
  pointer-events: auto;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 4px;
  padding: 4px 6px;
  background: rgba(18, 20, 28, 0.92);
  border: 1px solid #2a2e3a;
  border-radius: 10px;
  box-shadow: 0 8px 28px rgba(0,0,0,.45);
}
#obs-tabbed-tabs .pt-tab {
  border: 1px solid transparent;
  background: transparent;
  color: #94a3b8;
  font: 600 11px/1 Inter, system-ui, sans-serif;
  padding: 6px 10px;
  border-radius: 7px;
  cursor: pointer;
}
#obs-tabbed-tabs .pt-tab:hover { color: #e8eaf0; background: #1e2029; }
#obs-tabbed-tabs .pt-tab.is-active {
  color: #e8eaf0;
  background: #243044;
  border-color: #3b82f6;
}
#obs-tabbed-tabs .pt-btn {
  border: 1px solid #2a2e3a;
  background: #1a1d27;
  color: #e8eaf0;
  font: 600 11px/1 Inter, system-ui, sans-serif;
  padding: 7px 11px;
  border-radius: 8px;
  cursor: pointer;
  white-space: nowrap;
}
#obs-tabbed-tabs .pt-btn:hover {
  border-color: #3b82f6;
  background: #232633;
}
`;
  document.head.appendChild(s);
}

export function setuptabbedTabBar(): void {
  if (installed) return;
  installed = true;
  // Migrated to top ribbon - do not show bottom tab bar
  const RIBBON_MIGRATED = true;
  if (RIBBON_MIGRATED) {
    const kill = () => {
      const el = document.getElementById("obs-tabbed-tabs");
      if (el) el.style.display = "none";
    };
    kill();
    window.setTimeout(kill, 500);
    console.log("[tabbed-tab-bar] skipped UI - tools moved to top ribbon");
    return;
  }
  installStyle();

  root = document.createElement("div");
  root.id = "obs-tabbed-tabs";
  document.body.appendChild(root);
  render();

  // Hide floaters after other modules create them
  hideFloaters();
  window.setTimeout(hideFloaters, 500);
  window.setTimeout(hideFloaters, 1500);
  window.setTimeout(hideFloaters, 3000);

  // Observe new floaters
  const mo = new MutationObserver(() => hideFloaters());
  mo.observe(document.body, { childList: true, subtree: true });

  obstabbedTabs = {
    setTab: (id: string) => {
      activeTab = id;
      render();
    },
    showFloaters: () => {
      document.querySelectorAll("[data-tabbed-hidden]").forEach((el) => {
        (el as HTMLElement).style.display = "";
        el.removeAttribute("data-tabbed-hidden");
      });
    },
  };

  console.log("[tabbed-tab-bar] tabbed ribbon ready (floaters hidden)");
}
