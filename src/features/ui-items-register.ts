/**
 * Registers all built-in UI items with the ui-registry.
 *
 * Called once during boot, after every feature has been set up so the
 * features object is populated.
 */

import { ctx } from "../core/context";
import { registerUiItem, loadStoredVisibility, persistItem } from "../modules/ui-registry";

function getFeatures(): any { return ctx.features as any; }

export function registerUiItems(): void {
  const F = getFeatures();
  const stored = loadStoredVisibility();

  const safeToggle = (id: string, toggle: () => void) => {
    try { toggle(); } catch { /* */ }
    persistItem(id, true);
  };

  // ── ViewCube ─────────────────────────────────────────────────────
  registerUiItem({
    id: "viewcube",
    label: "ViewCube",
    group: "bars",
    available: true,
    isVisible: () => {
      try { return !!(ctx.features as any).viewCube?.isVisible?.(); } catch { return false; }
    },
    toggle: () => {
      const nav = (ctx.features as any).viewCube;
      try { nav?.isVisible?.() ? nav.hide() : nav.show(); } catch { /* */ }
    },
  });

  // ── Navigation Bar ───────────────────────────────────────────────
  registerUiItem({
    id: "nav-bar",
    label: "Navigation Bar",
    group: "bars",
    available: true,
    isVisible: () => {
      try { return !!F.navigationBar?.isVisible?.(); } catch { return false; }
    },
    toggle: () => {
      try { F.navigationBar?.toggle?.(); } catch { /* */ }
    },
  });

  // ── Project Browser ──────────────────────────────────────────────
  registerUiItem({
    id: "project-browser",
    label: "Project Browser",
    group: "panels",
    available: true,
    isVisible: () => {
      try { return !!F.projectBrowser?.isVisible?.(); } catch { return false; }
    },
    toggle: () => {
      try { F.projectBrowser?.toggle?.(); } catch { /* */ }
    },
  });

  // ── System Browser ───────────────────────────────────────────────
  // Implemented (features/system-browser.ts). These rows used to claim
  // "not yet implemented" — an honesty regression if the runtime patch
  // (ui-items-register-patch) ever failed to load.
  registerUiItem({
    id: "system-browser",
    label: "System Browser",
    group: "panels",
    available: true,
    isVisible: () => {
      try { return !!F.systemBrowser?.isVisible?.(); } catch { return false; }
    },
    toggle: () => {
      try {
        if (F.systemBrowser?.toggle) F.systemBrowser.toggle();
        else void import("./system-browser").then((m: any) => { m.setupSystemBrowser?.(); m.toggleSystemBrowser?.(); });
      } catch { /* */ }
    },
  });

  // ── Properties
  registerUiItem({
    id: "family-browser",
    label: "Family Browser",
    group: "panels",
    available: true,
    isVisible: () => {
      try { return !!F.familyBrowser?.isVisible?.(); } catch { return false; }
    },
    toggle: () => {
      try { F.familyBrowser?.toggle?.(); } catch { /* */ }
    },
  });
  // ----------------------------------------------------------------
  registerUiItem({
    id: "properties",
    label: "Properties",
    group: "panels",
    available: true,
    isVisible: () => {
      try { return !!F.propertyPalette?.isVisible?.(); } catch { return false; }
    },
    toggle: () => {
      try { F.propertyPalette?.toggle?.(); } catch { /* */ }
    },
  });

  // ── MEP Fabrication Parts ────────────────────────────────────────
  // Implemented (features/mep-fabrication.ts) — see the honesty note above.
  registerUiItem({
    id: "mep-fabrication",
    label: "MEP Fabrication Parts",
    group: "panels",
    available: true,
    isVisible: () => {
      try { return !!F.mepFabrication?.isVisible?.(); } catch { return false; }
    },
    toggle: () => {
      try {
        if (F.mepFabrication?.toggle) F.mepFabrication.toggle();
        else void import("./mep-fabrication").then((m: any) => { m.setupMepFabrication?.(); m.toggleMepFabrication?.(); });
      } catch { /* */ }
    },
  });

  // ── Parametric Modeling Toolkit ─────────────────────────────────
  registerUiItem({
    id: "parametric-tools",
    label: "Parametric Modeling Toolkit",
    group: "panels",
    available: true,
    isVisible: () => {
      try { return !!F.parametricTools?.isVisible?.(); } catch { return false; }
    },
    toggle: () => {
      try {
        if (F.parametricTools?.toggle) F.parametricTools.toggle();
        else void import("./parametric-tools").then((m: any) => { m.setupParametricTools?.(); m.toggleParametricTools?.(); });
      } catch { /* */ }
    },
  });

  // ── P&ID Modeler ─────────────────────────────────────────────────
  // Implemented (features/pid-modeler.ts) — see the honesty note above.
  registerUiItem({
    id: "pid-modeler",
    label: "P&ID Modeler",
    group: "panels",
    available: true,
    isVisible: () => {
      try { return !!F.pidModeler?.isVisible?.(); } catch { return false; }
    },
    toggle: () => {
      try {
        if (F.pidModeler?.toggle) F.pidModeler.toggle();
        else void import("./pid-modeler").then((m: any) => { m.setupPidModeler?.(); m.togglePidModeler?.(); });
      } catch { /* */ }
    },
  });

  // ── Status Bar ───────────────────────────────────────────────────
  // ---- Advanced / Critical Gaps toolbar (open / close) -----------------
  // The [D] [H] [S] [A] [L] [C] [R] [P] toolbar. Starts hidden.
  registerUiItem({
    id: "critical-gaps-toolbar",
    label: "Advanced Toolbar ([D] [H] [S] ...)",
    group: "bars",
    available: true,
    isVisible: () => {
      try {
        return !!(ctx.features as any)?.criticalGapsUI?.isVisible?.();
      } catch {
        return false;
      }
    },
    toggle: () => {
      try {
        (ctx.features as any)?.criticalGapsUI?.toggle?.();
      } catch {
        /* */
      }
    },
  });

  registerUiItem({
    id: "status-bar",
    label: "Status Bar",
    group: "bars",
    available: true,
    isVisible: () => {
      const el = document.querySelector(".bb-status") as HTMLElement | null;
      return !!el && el.style.display !== "none";
    },
    toggle: () => {
      const el = document.querySelector(".bb-status") as HTMLElement | null;
      if (!el) return;
      el.style.display = el.style.display === "none" ? "" : "none";
      window.dispatchEvent(new Event("resize"));
    },
  });

  // ── Status Bar · Worksets ────────────────────────────────────────
  registerUiItem({
    id: "status-bar-worksets",
    label: "Status Bar - Worksets",
    group: "bars",
    available: true,
    isVisible: () => {
      try { return !!F.worksetsBadge?.isVisible?.(); } catch { return false; }
    },
    toggle: () => {
      try {
        if (F.worksetsBadge?.toggle) F.worksetsBadge.toggle();
        else toggleStatusBadge("worksets");
      } catch { toggleStatusBadge("worksets"); }
    },
  });

  // ── Status Bar · Design Options ──────────────────────────────────
  registerUiItem({
    id: "status-bar-design-options",
    label: "Status Bar - Design Options",
    group: "bars",
    available: true,
    isVisible: () => {
      try { return !!F.designOptionsBadge?.isVisible?.(); } catch { return false; }
    },
    toggle: () => {
      try {
        if (F.designOptionsBadge?.toggle) F.designOptionsBadge.toggle();
        else toggleStatusBadge("design-options");
      } catch { toggleStatusBadge("design-options"); }
    },
  });

  void safeToggle;
  void stored;
}

/** Adds a small label to the bottom status bar for a named feature. */
function toggleStatusBadge(kind: "worksets" | "design-options"): void {
  const bar = document.querySelector(".bb-status") as HTMLElement | null;
  if (!bar) return;
  const id = "obs-status-" + kind;
  const existing = document.getElementById(id);
  if (existing) { existing.remove(); return; }

  const label = document.createElement("span");
  label.id = id;
  label.className = "bb-status__seg";
  label.style.cssText = "padding:0 6px;font-size:10.5px;color:#94a3b8;opacity:.9";
  label.textContent = kind === "worksets" ? "Worksets: 1" : "Design Options: Main";
  bar.appendChild(label);
}