/**
 * GIS point-pick mode — click a point in the 3D view for the point
 * inspector. A tool mode in the measure tool's shape (src/features/
 * measure.ts), not a new input system:
 *
 *   • Enter it from the inspector dialog ("Pick in 3D view") or from the
 *     command palette ("GIS: pick a point in the 3D view"). The dialog
 *     closes while picking — it covers the viewport — and reopens with
 *     the picked point filled in.
 *   • One click picks one point and exits the mode (single-shot): the
 *     picked point is handed to the inspector, which is the thing the
 *     user asked for. Clicking again would need re-entering the mode.
 *   • The click raycasts model geometry first (OBC Raycasters, POINT /
 *     LINE / FACE snapping, exactly like measure's pickPoint); a click
 *     that misses all geometry falls back to the ground plane y = 0
 *     (resolvePickedPoint in ./point-picking). A click that meets
 *     neither leaves the mode armed and says so in the HUD.
 *   • Esc cancels (escape-all scope "gis-point-pick", plus the local
 *     fallback measure keeps). While the mode is on, the highlighter is
 *     off and a pick click does not also select a fragment (selection's
 *     anyBlockingToolActive checks ctx.features.gisPointPick).
 *   • The picked point gets a marker ball in the scene (the measure
 *     tool's ball, cyan) so the user can see which point the report is
 *     about while the inspector dialog is open. The dialog clears it
 *     when it closes.
 *
 * Wiring: setupGisPointPick() is called from a main.ts boot step (like
 * the room tool and the critical-workflow packs), because setupBimGaps()
 * — where the GIS commands were first registered — is never invoked, so
 * without this step the inspector commands would stay unwired in the
 * shipped app. The commands are registered here, under the same ids
 * ("rg-gis-inspect", "rg-gis-pick") a later setupBimGaps wiring would
 * use, so that wiring would simply replace them with identical ones.
 * The "Project: set coordinate system (IFC georeference)" command
 * ("rg-georef") is registered here for the same reason: it was
 * unreachable in the shipped app for exactly the same cause, and the
 * point inspector's own hint text tells the user to run it. Its row
 * (like the "rg-gis-inspect" row) was removed from setupBimGaps'
 * command table so each id has a single registration site — the tool
 * catalog gate fails on duplicate registrations across files.
 */
import * as THREE from "three";
import * as OBC from "@thatopen/components";
import * as FRAGS from "@thatopen/fragments";
import { ctx } from "../../core/context";
import { isDrawingActive } from "../../features/drawing";
import { registerEscapeScope } from "../../core/escape-all";
import { notify } from "../../core/notify";
import {
  rayGroundPlaneY0, clientToNdc, resolvePickedPoint, describePickSource,
  type PickedPoint, type PickSource,
} from "./point-picking";
import type { ModelPoint } from "./point-coordinate-system";

export type { PickedPoint, PickSource };

const MARKER_COLOR = 0x22d3ee;
const MARKER_RADIUS = 0.06;

const pickGroup = new THREE.Group();
pickGroup.name = "obs-gis-pick";

let hud: HTMLDivElement | null = null;
let enabled = false;
let pickArmed = false; // ignore the click that enabled the tool
let onPick: ((picked: PickedPoint) => void) | null = null;
let pickedPoint: PickedPoint | null = null;
let installed = false;
let downPos: { x: number; y: number } | null = null;

export function isPointPickEnabled(): boolean {
  return enabled;
}

export function getPickedPoint(): PickedPoint | null {
  return pickedPoint;
}

/** The marker ball for the picked point. Kept while the inspector shows it. */
export function showPickedPointMarker(point: ModelPoint, source: PickSource = "geometry"): void {
  clearPickedPointMarker();
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(MARKER_RADIUS, 12, 12),
    new THREE.MeshBasicMaterial({ color: MARKER_COLOR, depthTest: false }),
  );
  m.position.set(point[0], point[1], point[2]);
  m.renderOrder = 1001;
  pickGroup.add(m);
  pickedPoint = { point: [...point], source };
}

export function clearPickedPointMarker(): void {
  while (pickGroup.children.length) {
    const ch = pickGroup.children[0] as THREE.Object3D;
    pickGroup.remove(ch);
    const mesh = ch as THREE.Mesh;
    mesh.geometry?.dispose?.();
    (mesh.material as THREE.Material | undefined)?.dispose?.();
  }
  pickedPoint = null;
}

function ensureHud(): void {
  if (hud) return;
  hud = document.createElement("div");
  hud.id = "obs-gis-pick-hud";
  hud.style.cssText =
    "position:absolute;left:50%;bottom:56px;transform:translateX(-50%);z-index:55;" +
    "padding:8px 14px;border-radius:8px;background:rgba(20,22,30,.92);border:1px solid #22d3ee;" +
    "color:#e2e8f0;font:12px system-ui,sans-serif;pointer-events:none;display:none;" +
    "box-shadow:0 8px 24px rgba(0,0,0,.45);white-space:nowrap";
  try {
    ctx.rightHost.appendChild(hud);
  } catch {
    document.body.appendChild(hud);
  }
}

function updateHud(note?: string): void {
  ensureHud();
  if (!hud) return;
  if (!enabled) {
    hud.style.display = "none";
    return;
  }
  hud.style.display = "block";
  hud.innerHTML =
    `<b style="color:#22d3ee">GIS PICK</b> · click a point in the 3D view` +
    ` · <span style="opacity:.7">Esc cancel</span>` +
    (note ? ` · <span style="color:#fca5a5">${note}</span>` : "");
}

/**
 * Enable or disable pick mode. `onPick` (when enabling) is called once
 * with the picked point, then the mode exits on its own. Enabling clears
 * any marker from an earlier pick, so a stale ball can never be mistaken
 * for the new point.
 */
export function setPointPickEnabled(on: boolean, cb?: (picked: PickedPoint) => void): void {
  enabled = on;
  onPick = on ? (cb ?? null) : null;
  try {
    ctx.highlighter.enabled = !on;
  } catch {
    /* */
  }
  if (on) {
    clearPickedPointMarker();
    pickArmed = false;
    window.setTimeout(() => {
      pickArmed = true;
    }, 120);
  }
  updateHud();
  try {
    window.dispatchEvent(new CustomEvent("obs:gis-point-pick-changed", { detail: { enabled: on } }));
  } catch {
    /* */
  }
}

/** Exit pick mode and drop the marker. Returns true if the mode was on. */
export function cancelPointPick(): boolean {
  // Only the armed mode is cancellable: a marker left over from a pick
  // belongs to the inspector dialog that is showing it, and Esc there
  // closes the dialog (which clears the marker) instead.
  if (!enabled) return false;
  setPointPickEnabled(false);
  clearPickedPointMarker();
  updateHud();
  return true;
}

/** Raycast the click: geometry first, ground plane y = 0 as the fallback. */
async function pickPoint(clientX: number, clientY: number): Promise<PickedPoint | null> {
  let geometryHit: ModelPoint | null = null;
  try {
    const caster: any = ctx.components.get(OBC.Raycasters).get(ctx.world);
    const result: any = await caster.castRay({
      snappingClasses: [FRAGS.SnappingClass.POINT, FRAGS.SnappingClass.LINE, FRAGS.SnappingClass.FACE],
      mouse: { x: clientX, y: clientY },
    });
    if (result?.point) {
      const p = result.point as THREE.Vector3;
      geometryHit = [p.x, p.y, p.z];
    }
  } catch (err) {
    console.warn("[gis-point-pick] castRay", err);
  }
  let groundPoint: ModelPoint | null = null;
  try {
    const cam = ctx.world.camera.three as THREE.Camera;
    const host = ctx.rightHost;
    if (cam && host) {
      const ndc = clientToNdc(clientX, clientY, host.getBoundingClientRect());
      if (ndc) {
        const rc = new THREE.Raycaster();
        rc.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), cam);
        const o = rc.ray.origin;
        const d = rc.ray.direction;
        groundPoint = rayGroundPlaneY0([o.x, o.y, o.z], [d.x, d.y, d.z]);
      }
    }
  } catch {
    /* */
  }
  return resolvePickedPoint(geometryHit, groundPoint);
}

function commitPick(picked: PickedPoint): void {
  showPickedPointMarker(picked.point, picked.source);
  const cb = onPick;
  setPointPickEnabled(false);
  updateHud();
  try {
    window.dispatchEvent(new CustomEvent("obs:gis-point-picked", {
      detail: { point: picked.point, source: picked.source },
    }));
  } catch {
    /* */
  }
  if (cb) {
    try {
      cb(picked);
    } catch (err) {
      console.warn("[gis-point-pick] onPick", err);
    }
  }
}

/**
 * Enter pick mode; on a pick, open the inspector on the picked point.
 * The real implementation lives in ./point-coordinate-ui (it owns the
 * dialog); this is a thin forwarder so the command registered in
 * setupGisPointPick does not create a static import cycle.
 */
export function pickPointAndInspect(): void {
  void import("./point-coordinate-ui").then((m) => {
    m.pickPointAndInspect();
  }).catch((err) => {
    console.warn("[gis-point-pick] could not start picking", err);
  });
}

export function describePickedPoint(picked: PickedPoint): string {
  const [x, y, z] = picked.point;
  return `Point (${x.toFixed(3)}, ${y.toFixed(3)}, ${z.toFixed(3)}) — ${describePickSource(picked.source)}.`;
}

export function setupGisPointPick(): void {
  if (installed) return;
  installed = true;

  try {
    ctx.world.scene.three.add(pickGroup);
  } catch {
    /* */
  }
  ensureHud();

  ctx.rightHost.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    downPos = { x: e.clientX, y: e.clientY };
  });

  ctx.rightHost.addEventListener("click", (e) => {
    if (e.button !== 0) return;
    const d = downPos;
    downPos = null;
    if (!enabled || isDrawingActive() || !pickArmed) return;
    if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return; // a drag (orbit/pan), not a click
    void (async () => {
      const picked = await pickPoint(e.clientX, e.clientY);
      if (!picked) {
        updateHud("No point there — the camera is looking away from the ground plane.");
        return;
      }
      commitPick(picked);
    })();
  });

  registerEscapeScope({
    id: "gis-point-pick",
    priority: 720,
    cancel: () => cancelPointPick(),
  });

  // Local fallback if escape-all is not installed: Esc exits pick mode.
  window.addEventListener("keydown", (e) => {
    if (!enabled || e.key !== "Escape") return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    cancelPointPick();
    e.preventDefault();
    e.stopPropagation();
  });

  // The GIS inspector commands, registered here (not in setupBimGaps,
  // which is never invoked) so they exist in the shipped app. The
  // "Project: set coordinate system (IFC georeference)" command and the
  // "GIS: set project base point & survey point" command are registered
  // here too, for the same reason.
  void import("../../features/command-palette").then(({ registerCommand }) => {
    registerCommand({
      id: "rg-georef",
      label: "Project: set coordinate system (IFC georeference)",
      category: "Export",
      run: async () => {
        const { openGeorefDialog } = await import("../export/georef-ui");
        const r = await openGeorefDialog();
        if (r.changed || r.message) notify(r.changed ? "success" : "info", r.message, { timeout: 5000 });
      },
    });
    registerCommand({
      id: "rg-gis-base-survey",
      label: "GIS: set project base point & survey point",
      category: "Export",
      run: async () => {
        const { openBaseSurveyDialog } = await import("./point-coordinate-ui");
        const r = await openBaseSurveyDialog();
        if (r.changed || r.message) notify(r.changed ? "success" : "info", r.message, { timeout: 5000 });
      },
    });
    registerCommand({
      id: "rg-gis-inspect",
      label: "GIS: inspect point coordinates",
      category: "Export",
      run: async () => {
        const { openPointInspectorDialog } = await import("./point-coordinate-ui");
        await openPointInspectorDialog();
      },
    });
    registerCommand({
      id: "rg-gis-pick",
      label: "GIS: pick a point in the 3D view",
      category: "Export",
      run: () => pickPointAndInspect(),
    });
  }).catch((err) => {
    console.warn("[gis-point-pick] could not register commands", err);
  });

  const api = {
    isEnabled: isPointPickEnabled,
    enable: (cb?: (picked: PickedPoint) => void) => setPointPickEnabled(true, cb),
    disable: () => setPointPickEnabled(false),
    cancel: cancelPointPick,
    pickAndInspect: pickPointAndInspect,
    showMarker: showPickedPointMarker,
    clearMarker: clearPickedPointMarker,
    getPickedPoint,
    state: () => ({ enabled, armed: pickArmed, picked: pickedPoint }),
  };
  ctx.features.gisPointPick = api;
  console.log("[gis-point-pick] pick mode ready — GIS: pick a point in the 3D view · Esc cancels");
}
