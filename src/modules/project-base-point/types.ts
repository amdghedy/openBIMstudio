// legacy module-local state (formerly on window)
// eslint-disable-next-line no-unused-vars
let obsBasePoint: any;

/**
 * Project base point & survey point — shared coordinate system.
 *
 * RVT's "Project Base Point" defines the internal origin used for
 * all geometry. The "Survey Point" defines the real-world coordinate
 * (GIS/ GPS) used for site coordination. Together they enable
 * federated models from different sources to align.
 */

export interface ProjectBasePoint {
  /** Easting (X) in project coordinates (m). */
  easting: number;
  /** Northing (Z) in project coordinates (m). */
  northing: number;
  /** Elevation (Y) in project coordinates (m). */
  elevation: number;
  /** Angle from project north to true north (degrees, clockwise). */
  angleToNorth: number;
}

export interface SurveyPoint {
  /** Real-world Easting (m). */
  surveyEasting: number;
  /** Real-world Northing (m). */
  surveyNorthing: number;
  /** Real-world Elevation (m). */
  surveyElevation: number;
}

let basePoint: ProjectBasePoint = { easting: 0, northing: 0, elevation: 0, angleToNorth: 0 };
let surveyPt: SurveyPoint = { surveyEasting: 0, surveyNorthing: 0, surveyElevation: 0 };

export function getProjectBasePoint(): ProjectBasePoint { return { ...basePoint }; }
export function setProjectBasePoint(p: Partial<ProjectBasePoint>): void {
  basePoint = { ...basePoint, ...p };
  console.log("[project-base-point] updated:", basePoint);
}
export function getSurveyPoint(): SurveyPoint { return { ...surveyPt }; }
export function setSurveyPoint(p: Partial<SurveyPoint>): void {
  surveyPt = { ...surveyPt, ...p };
  console.log("[survey-point] updated:", surveyPt);
}

/* ───────────────────────────── persistence ───────────────────────────── */

/** Saved shape for the Project Base Point / Survey Point (stored as `baseSurveyPoints` in a project). */
export interface BaseSurveyState { basePoint: ProjectBasePoint; surveyPoint: SurveyPoint }

export function exportBaseSurveyState(): BaseSurveyState {
  return { basePoint: { ...basePoint }, surveyPoint: { ...surveyPt } };
}

export function resetBaseSurveyState(): void {
  basePoint = { easting: 0, northing: 0, elevation: 0, angleToNorth: 0 };
  surveyPt = { surveyEasting: 0, surveyNorthing: 0, surveyElevation: 0 };
}

/** Normalise an angle to (-180, 180], like normalizeAngle in src/modules/north/north.ts. */
const normaliseAngle = (deg: number): number => {
  let a = deg % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return Math.abs(a) < 1e-9 ? 0 : Math.round(a * 1e6) / 1e6;
};

/**
 * Restore from a saved project document; invalid data is ignored and reported
 * rather than trusted (same pattern as restoreGeoref). A document without the
 * field (older project) resets to the defaults.
 */
export function importBaseSurveyState(raw: unknown): { restored: boolean; reason?: string } {
  if (raw == null) { resetBaseSurveyState(); return { restored: false }; }
  const problems: string[] = [];
  const r = raw as { basePoint?: Record<string, unknown>; surveyPoint?: Record<string, unknown> };
  if (!r || typeof r !== "object") problems.push("baseSurveyPoints: must be an object with basePoint and surveyPoint.");
  const check = (label: string, p: Record<string, unknown> | undefined, fields: string[]) => {
    if (!p || typeof p !== "object") { problems.push(`${label}: must be an object.`); return; }
    for (const f of fields) if (typeof p[f] !== "number" || !Number.isFinite(p[f] as number)) problems.push(`${label}.${f}: must be a finite number.`);
  };
  check("basePoint", r?.basePoint, ["easting", "northing", "elevation", "angleToNorth"]);
  check("surveyPoint", r?.surveyPoint, ["surveyEasting", "surveyNorthing", "surveyElevation"]);
  if (problems.length) { resetBaseSurveyState(); return { restored: false, reason: problems.join(" ") }; }
  basePoint = {
    easting: r.basePoint!.easting as number, northing: r.basePoint!.northing as number,
    elevation: r.basePoint!.elevation as number, angleToNorth: normaliseAngle(r.basePoint!.angleToNorth as number),
  };
  surveyPt = {
    surveyEasting: r.surveyPoint!.surveyEasting as number, surveyNorthing: r.surveyPoint!.surveyNorthing as number,
    surveyElevation: r.surveyPoint!.surveyElevation as number,
  };
  return { restored: true };
}

/** Convert project coordinates → real-world (survey) coordinates. */
export function projectToSurvey(x: number, y: number, z: number): [number, number, number] {
  const angle = basePoint.angleToNorth * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const dx = x - basePoint.easting;
  const dz = z - basePoint.northing;
  const rotX = dx * cos - dz * sin;
  const rotZ = dx * sin + dz * cos;
  return [
    surveyPt.surveyEasting + rotX,
    y - basePoint.elevation + surveyPt.surveyElevation,
    surveyPt.surveyNorthing + rotZ,
  ];
}

/** Convert real-world (survey) → project coordinates. */
export function surveyToProject(x: number, y: number, z: number): [number, number, number] {
  const angle = -basePoint.angleToNorth * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const dx = x - surveyPt.surveyEasting;
  const dz = z - surveyPt.surveyNorthing;
  const rotX = dx * cos - dz * sin;
  const rotZ = dx * sin + dz * cos;
  return [
    basePoint.easting + rotX,
    y - surveyPt.surveyElevation + basePoint.elevation,
    basePoint.northing + rotZ,
  ];
}

let installed = false;
export function setupProjectBasePoint() {
  if (installed) return; installed = true;
  obsBasePoint = {
    get: getProjectBasePoint, set: setProjectBasePoint,
    getSurvey: getSurveyPoint, setSurvey: setSurveyPoint,
    toSurvey: projectToSurvey, toProject: surveyToProject,
  };
  console.log("[project-base-point] ready. Configure shared coordinates via the base-point API.");
}
