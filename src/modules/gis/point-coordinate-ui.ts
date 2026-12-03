/**
 * GIS point inspector UI: the dialogs behind the "GIS: inspect point
 * coordinates" and "GIS: set project base point & survey point" commands.
 *
 * The inspector dialog is a custom modal in the style of the "Rotate True
 * North" dialog (src/features/north-ui.ts): X/Y/Z inputs in model metres,
 * an optional CRS WKT box, and the report from formatPointReport() shown
 * live in the same dialog. The base/survey dialog uses the shared form
 * modal, exactly like the Project coordinate system dialog
 * (src/modules/export/georef-ui.ts).
 *
 * The point can also be picked in the 3D view instead of typed: the
 * dialog's "Pick in 3D view" button (or the "GIS: pick a point in the
 * 3D view" command) closes the dialog, arms the pick mode in
 * ./point-pick-mode, and reopens the dialog with the picked point
 * filled in — the mode raycasts model geometry first and falls back to
 * the ground plane y = 0, and the dialog says which one the point came
 * from. Selection is still a list of element keys (see getSelectedKeys
 * in src/modules/bim-gaps/visibility-bridge.ts), not a 3D point, so
 * picking goes through the raycast mode, not the selection.
 * The X/Y/Z form keeps working as before. The report always says which
 * frames could be computed and why, when one could not.
 */
import { escapeHtml } from "../../core/html-escape";
import { openFormModal } from "../../features/form-modal";
import { describeGeoref, getGeoref } from "../export/ifc-georef";
import {
  getProjectBasePoint, getSurveyPoint, setProjectBasePoint, setSurveyPoint,
  resetBaseSurveyState, type ProjectBasePoint, type SurveyPoint,
} from "../project-base-point/types";
import {
  inspectPoint, formatPointReport, setupFromLiveState, getCrsWkt, setCrsWkt,
  type CoordinateSystemSetup, type ModelPoint,
} from "./point-coordinate-system";
import {
  setPointPickEnabled, showPickedPointMarker, clearPickedPointMarker,
} from "./point-pick-mode";
import { describePickSource, type PickSource } from "./point-picking";

/* ───────────────────────────── point inspector ───────────────────────────── */

/** Read the current project setup (georeference, base/survey points, true north, CRS WKT). */
export function currentSetup(): CoordinateSystemSetup {
  return setupFromLiveState();
}

/**
 * Enter pick mode and reopen the inspector on the picked point. Used by
 * the dialog's "Pick in 3D view" button (after it closes the dialog)
 * and by the "GIS: pick a point in the 3D view" command.
 */
export function pickPointAndInspect(): void {
  setPointPickEnabled(true, (picked) => {
    void openPointInspectorDialog(picked.point, picked.source);
  });
}

/**
 * Open the point inspector. `initialPoint` prefills the X/Y/Z form
 * (a picked point, when the dialog was opened from pick mode);
 * `pickSource` says where that point came from and is shown in the
 * dialog, with a marker ball left in the scene until the dialog closes.
 * Resolves when the dialog is closed.
 */
export function openPointInspectorDialog(initialPoint?: ModelPoint, pickSource?: PickSource): Promise<void> {
  return new Promise((resolve) => {
    const setup = setupFromLiveState();
    const start: ModelPoint = initialPoint ?? [0, 0, 0];
    const wrap = document.createElement("div");
    wrap.style.cssText = "position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center";
    wrap.innerHTML = `
      <div style="background:#141821;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:10px;padding:18px 20px;width:620px;max-width:94vw;max-height:88vh;overflow-y:auto;font:13px/1.45 system-ui,sans-serif;box-shadow:0 20px 60px rgba(0,0,0,.6)">
        <div style="font-weight:700;font-size:15px;margin-bottom:4px">Inspect point coordinates</div>
        <div style="opacity:.8;margin-bottom:12px">Enter a point in model coordinates (x east, y up, z north, in metres), or pick one in the 3D view.
        The report shows it in every frame at once — model, project, survey/map and world — and says plainly when a frame cannot be computed.
        ${setup.georef ? `Project coordinate system: ${escapeHtml(describeGeoref(setup.georef))}` : "No project coordinate system is set yet — set one with “Project: set coordinate system”, or set a Project Base Point / Survey Point."}</div>
        ${pickSource ? `<div style="margin-bottom:12px;padding:8px 10px;border:1px solid #22d3ee;border-radius:6px;background:rgba(34,211,238,.08)">Point ${escapeHtml(describePickSource(pickSource))} — shown by the marker in the 3D view.</div>` : ""}
        <div style="display:flex;gap:8px;margin-bottom:8px">
          <label style="flex:1">X (east, m)<input id="pc-x" type="number" step="0.001" value="${start[0]}" style="width:100%;box-sizing:border-box;padding:8px;background:#0e1017;border:1px solid #2a2e3a;border-radius:6px;color:#e8eaf0" /></label>
          <label style="flex:1">Y (up, m)<input id="pc-y" type="number" step="0.001" value="${start[1]}" style="width:100%;box-sizing:border-box;padding:8px;background:#0e1017;border:1px solid #2a2e3a;border-radius:6px;color:#e8eaf0" /></label>
          <label style="flex:1">Z (north, m)<input id="pc-z" type="number" step="0.001" value="${start[2]}" style="width:100%;box-sizing:border-box;padding:8px;background:#0e1017;border:1px solid #2a2e3a;border-radius:6px;color:#e8eaf0" /></label>
        </div>
        <label style="display:block;opacity:.8;margin-bottom:4px">CRS WKT (.prj text, optional) — used only for longitude/latitude; it is not part of the IFC georeference and is saved with the project.</label>
        <textarea id="pc-wkt" placeholder="PROJCS[&quot;WGS_1984_UTM_Zone_18N&quot;, …]" style="width:100%;box-sizing:border-box;min-height:56px;resize:vertical;padding:8px;background:#0e1017;border:1px solid #2a2e3a;border-radius:6px;color:#e8eaf0;font:12px system-ui,sans-serif">${escapeHtml(getCrsWkt() ?? "")}</textarea>
        <div id="pc-err" style="color:#fca5a5;min-height:16px;font-size:12px;margin:6px 0"></div>
        <pre id="pc-report" style="white-space:pre-wrap;word-break:break-word;background:#0e1017;border:1px solid #2a2e3a;border-radius:6px;padding:12px;margin:0 0 12px;font:12px/1.5 ui-monospace,monospace"></pre>
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button type="button" id="pc-pick" style="padding:7px 14px;border-radius:6px;border:1px solid #22d3ee;background:#0e2a30;color:#a5f3fc;cursor:pointer;margin-inline-end:auto">Pick in 3D view</button>
          <button type="button" id="pc-close" style="padding:7px 14px;border-radius:6px;border:1px solid #2a2e3a;background:#1e2430;color:#e8eaf0;cursor:pointer">Close</button>
          <button type="button" id="pc-inspect" style="padding:7px 14px;border-radius:6px;border:1px solid #2563eb;background:#2563eb;color:#fff;cursor:pointer">Inspect</button>
        </div>
      </div>`;
    const done = () => { wrap.remove(); clearPickedPointMarker(); resolve(); };
    const num = (id: string): number => {
      const el = wrap.querySelector(`#${id}`) as HTMLInputElement;
      const v = Number(el.value);
      return Number.isFinite(v) ? v : NaN;
    };
    // The last WKT application error, kept in the closure so a live
    // X/Y/Z refresh does not clear it while bad WKT still sits in the
    // box; cleared only when a WKT value applies successfully.
    let wktError: string | null = null;
    const inspect = (applyWkt = true) => {
      const err = wrap.querySelector("#pc-err") as HTMLElement;
      const report = wrap.querySelector("#pc-report") as HTMLElement;
      if (applyWkt) {
        const wkt = (wrap.querySelector("#pc-wkt") as HTMLTextAreaElement).value.trim();
        try {
          setCrsWkt(wkt || undefined);
          wktError = null;
        } catch (e) {
          // A half-typed or invalid WKT must never freeze the point
          // report: setCrsWkt only assigns after a successful parse, so
          // the previous WKT stays in force and the report below still
          // recomputes with it. The error is shown, not returned early.
          wktError = e instanceof Error ? e.message : String(e);
        }
      }
      const point: [number, number, number] = [num("pc-x"), num("pc-y"), num("pc-z")];
      try {
        const r = inspectPoint(setupFromLiveState(), point);
        report.textContent = formatPointReport(r);
        // Point is good: show a WKT error if there is one, else clear.
        err.textContent = wktError ?? "";
      } catch (e) {
        // Keep the last good report visible; show the error line instead.
        err.textContent = e instanceof Error ? e.message : String(e);
      }
    };
    // Live refresh: typing X/Y/Z recomputes the report on every
    // keystroke (inspectPoint is pure maths, so no debounce is needed).
    // The WKT box is applied on change (blur) and on Inspect instead:
    // a half-typed WKT would throw on every keystroke, so it must not
    // ride the live path — it only ever blocks the report on a bad
    // value when the user has finished typing it.
    const live = () => inspect(false);
    wrap.querySelector("#pc-x")!.addEventListener("input", live);
    wrap.querySelector("#pc-y")!.addEventListener("input", live);
    wrap.querySelector("#pc-z")!.addEventListener("input", live);
    wrap.querySelector("#pc-wkt")!.addEventListener("change", () => inspect(true));
    wrap.querySelector("#pc-inspect")!.addEventListener("click", () => inspect(true));
    wrap.querySelector("#pc-close")!.addEventListener("click", done);
    wrap.querySelector("#pc-pick")!.addEventListener("click", () => {
      // The dialog covers the viewport, so it has to close before the
      // user can click the 3D view; the pick reopens it on the point.
      done();
      pickPointAndInspect();
    });
    wrap.addEventListener("keydown", (e) => {
      if ((e as KeyboardEvent).key === "Escape") done();
      e.stopPropagation();
    });
    wrap.addEventListener("pointerdown", (e) => { if (e.target === wrap) done(); });
    document.body.appendChild(wrap);
    if (initialPoint && pickSource) {
      try {
        showPickedPointMarker(initialPoint, pickSource);
      } catch {
        /* marker is a nicety; the report is the point */
      }
    }
    (wrap.querySelector("#pc-x") as HTMLInputElement).focus();
    (wrap.querySelector("#pc-x") as HTMLInputElement).select();
    inspect();
  });
}

/* ───────────────────────────── base point / survey point ───────────────────────────── */

export function valuesToBaseSurvey(v: Record<string, unknown>): { basePoint: ProjectBasePoint; surveyPoint: SurveyPoint } {
  const n = (k: string, d: number): number => { const x = typeof v[k] === "number" ? (v[k] as number) : Number(v[k]); return Number.isFinite(x) ? x : d; };
  return {
    basePoint: {
      easting: n("easting", NaN), northing: n("northing", NaN), elevation: n("elevation", NaN),
      angleToNorth: n("angleToNorth", 0),
    },
    surveyPoint: {
      surveyEasting: n("surveyEasting", NaN), surveyNorthing: n("surveyNorthing", NaN), surveyElevation: n("surveyElevation", NaN),
    },
  };
}

const fmtPoint = (label: string, e: number, n: number, h: number, unit = "m"): string =>
  `${label} at E ${e} / N ${n} / H ${h} ${unit}`;

/** Dialog for the Project Base Point and Survey Point. Returns whether it changed and a summary message. */
export async function openBaseSurveyDialog(): Promise<{ changed: boolean; message: string }> {
  const curBase = getProjectBasePoint();
  const curSurvey = getSurveyPoint();
  const georef = getGeoref();
  const vals = await openFormModal({
    title: "Project base point & survey point",
    subtitle: `The Project Base Point is the project origin in model coordinates; the Survey Point is that point's real-world position. Both are saved with the project. ${describeGeoref(georef)}`,
    submitLabel: "Apply",
    width: 560,
    fields: [
      { kind: "checkbox", key: "clear", label: "Reset both points to their defaults (0, 0, 0)", default: false },
      { kind: "divider", key: "d1", label: "" },
      { kind: "number", key: "easting", label: "Project Base Point — Easting (model X)", default: curBase.easting, step: 0.001, unit: "m" },
      { kind: "number", key: "northing", label: "Project Base Point — Northing (model Z)", default: curBase.northing, step: 0.001, unit: "m" },
      { kind: "number", key: "elevation", label: "Project Base Point — Elevation (model Y)", default: curBase.elevation, step: 0.001, unit: "m" },
      { kind: "number", key: "angleToNorth", label: "Project Base Point — Angle to north", default: curBase.angleToNorth, step: 0.0001, unit: "°", hint: "Clockwise from project north to true north, as in Revit." },
      { kind: "divider", key: "d2", label: "" },
      { kind: "number", key: "surveyEasting", label: "Survey Point — Easting", default: curSurvey.surveyEasting, step: 0.001, unit: "m", hint: "Real-world eastings, in metres." },
      { kind: "number", key: "surveyNorthing", label: "Survey Point — Northing", default: curSurvey.surveyNorthing, step: 0.001, unit: "m" },
      { kind: "number", key: "surveyElevation", label: "Survey Point — Elevation", default: curSurvey.surveyElevation, step: 0.001, unit: "m" },
    ],
    onSubmit: (v) => {
      if (v.clear) return true;
      const { basePoint, surveyPoint } = valuesToBaseSurvey(v);
      return [basePoint.easting, basePoint.northing, basePoint.elevation, basePoint.angleToNorth,
        surveyPoint.surveyEasting, surveyPoint.surveyNorthing, surveyPoint.surveyElevation].every(Number.isFinite);
    },
  });
  if (!vals) return { changed: false, message: "Project Base Point and Survey Point unchanged." };
  if (vals.clear) {
    resetBaseSurveyState();
    return { changed: true, message: "Project Base Point and Survey Point reset to their defaults (0, 0, 0)." };
  }
  const { basePoint, surveyPoint } = valuesToBaseSurvey(vals);
  setProjectBasePoint(basePoint);
  setSurveyPoint(surveyPoint);
  const georefNow = getGeoref();
  const message =
    `${fmtPoint("Project Base Point", basePoint.easting, basePoint.northing, basePoint.elevation)}, angle to north ${basePoint.angleToNorth}°. ` +
    `${fmtPoint("Survey Point", surveyPoint.surveyEasting, surveyPoint.surveyNorthing, surveyPoint.surveyElevation)}. ` +
    (georefNow
      ? `The georeference (${georefNow.crsName}) is set, so the point inspector will show both survey routes.`
      : "No project coordinate system is set, so the inspector can show the map position only through the base/survey route; lon/lat needs a CRS (a UTM / Web Mercator EPSG code or a .prj/WKT in the inspector).");
  return { changed: true, message };
}
