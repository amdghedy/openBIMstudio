/**
 * Point coordinate system — one point, every frame at once (pure, no DOM, no I/O).
 *
 * Axes (the app's axes, everywhere): model x = east, y = up, z = north.
 * Project north is +Z. Lengths are in metres internally; survey / map
 * eastings, northings and heights are in the Georef's own unit.
 *
 * The four frames, for any model point (x, y, z):
 *  1. Model — the point as stored, in the model's own coordinates.
 *  2. Project — the point relative to the Project Base Point (the "project
 *     origin" in Revit terms). The model / internal origin (0, 0, 0) is a
 *     different point and is shown separately as distanceFromModelOrigin.
 *  3. Survey / map — eastings, northings, height in the project's map
 *     coordinate system, by two independent routes that are both shown:
 *       (a) via the Project Base Point / Survey Point, and
 *       (b) via the georeference (IfcMapConversion: model origin + rotation + scale).
 *     When both routes exist their E/N discrepancy is reported.
 *  4. World — WGS84 longitude / latitude, from the survey position through
 *     the CRS (a supplied .prj/WKT, a UTM EPSG code, EPSG:3857 or EPSG:4326).
 *
 * Rotation convention (verified against IfcMapConversion in
 * src/modules/export/ifc-georef.ts): `rotationDeg` is counter-clockwise
 * from grid east, stored as cos/sin in IfcMapConversion, so a model point
 * maps to the map as
 *   E = eastings + scale * (x*cos(rot) - z*sin(rot))
 *   N = northings + scale * (x*sin(rot) + z*cos(rot))
 *   H = orthogonalHeight + scale * y
 * with rot in radians. The inverse rotation is its transpose, not its
 * negation of the angle applied twice — see surveyToModel.
 *
 * Why the base/survey route does not call projectToSurvey directly:
 * projectToSurvey (src/modules/project-base-point/types.ts) reads the
 * module-local base/survey point, not a setup passed in. inspectPoint is
 * given an explicit setup, so it re-applies that function's exact formula
 * (same rotation by basePoint.angleToNorth, same offsets) to the setup's
 * own base/survey point — otherwise a setup for any project other than
 * the currently loaded one would silently be answered with the wrong
 * project's numbers. The test file proves the two agree when the module
 * state holds the same values.
 *
 * Honest limits (also surfaced in `notes`, never hidden):
 *  - No datum transformation. A CRS whose datum is not WGS84 / NAD83 /
 *    ETRS89 / GRS80-equivalent is reported, not shifted (see crsCaveats).
 *  - GIS layers are placed at their true model position when a project
 *    coordinate system is set (placeLayerOrLocal in gis-core.ts); without
 *    one they are centred on their own bounding box, not georeferenced
 *    to the model. When a file's CRS differs from the project's map CRS
 *    its coordinates are reprojected into the project CRS first (via
 *    lon/lat, using the maths in crs.ts); when either CRS is unknown or
 *    unsupported the file is placed as if it were in the project CRS
 *    and the import message says so plainly.
 *  - Heights / vertical datums are out of scope: H is the map height
 *    from the georeference, or the survey elevation, with no geoid shift.
 *  - A CRS is never guessed. If no usable CRS is known, world is null
 *    and the reason says what to supply.
 */

import { parseCrs, isCrs, unproject, project, crsCaveats, geographicCrs, type Crs } from "./crs";
import { validateGeoref, getGeoref, UNIT_TO_METRE, type Georef } from "../export/ifc-georef";
import { getProjectBasePoint, getSurveyPoint, type ProjectBasePoint, type SurveyPoint } from "../project-base-point/types";
import { bearingOfDirection, getNorthState } from "../north/north";

/* ───────────────────────────── types ───────────────────────────── */

export interface CoordinateSystemSetup {
  /** The project's map coordinate system (null = not georeferenced). */
  georef: Georef | null;
  /** Project Base Point — the project origin. Model x = easting, z = northing, y = elevation. */
  basePoint: ProjectBasePoint;
  /** Survey Point — the real-world position of the Project Base Point, in metres. */
  surveyPoint: SurveyPoint;
  /** Degrees clockwise from project north to true north (see src/modules/north/north.ts). */
  trueNorthAngleDeg: number;
  /** Optional .prj / WKT text for the map CRS (takes precedence over georef.crsName for lon/lat). */
  crsWkt?: string;
}

export type ModelPoint = [number, number, number];

export interface SurveyPosition {
  easting: number;
  northing: number;
  elevation: number;
  /** Unit of easting / northing / elevation: the Georef's unit, or "metre" for the base/survey route. */
  unit: string;
  /** Which route produced this position. */
  source: string;
}

export interface WorldPosition {
  lon: number;
  lat: number;
  /** Height in metres (from the survey position), or null when no survey position exists. */
  height: number | null;
  /** Name of the CRS the lon/lat came from. */
  crsName: string;
  source: string;
}

export type PointStatus = "complete" | "partial" | "not-georeferenced";

export interface PointInspection {
  model: { x: number; y: number; z: number };
  /** Relative to the Project Base Point: dx east, dy up, dz north (metres). */
  project: { dx: number; dy: number; dz: number };
  fromProjectOrigin: {
    /** Horizontal distance from the Project Base Point (metres). */
    horizontalDistance: number;
    /** Bearing clockwise from project north, 0..360. */
    bearingProjectNorth: number;
    /** Bearing clockwise from true north, 0..360. */
    bearingTrueNorth: number;
    /** Straight-line distance from the model/internal origin (0, 0, 0), metres. */
    distanceFromModelOrigin: number;
  };
  survey: {
    /** Via the Project Base Point / Survey Point (metres), or null with a reason. */
    viaBaseSurvey: SurveyPosition | null;
    viaBaseSurveyReason?: string;
    /** Via the georeference / IfcMapConversion (in the Georef's unit), or null with a reason. */
    viaGeoref: SurveyPosition | null;
    viaGeorefReason?: string;
    /** Horizontal E/N distance between the two routes, in metres, or null when only one route exists. */
    discrepancyM: number | null;
  };
  /** WGS84 lon/lat, or null with a plain-language reason in worldReason. */
  world: WorldPosition | null;
  worldReason?: string;
  status: PointStatus;
  /** Plain-language notes: limits, warnings and what is missing. */
  notes: string[];
  /** CRS name used for the world position (or the georef's name), or null. */
  crsName: string | null;
}

/* ───────────────────────────── CRS WKT holder + live setup ───────────────────────────── */

/**
 * Where an optional CRS WKT lives.
 *
 * The WKT is NOT part of the IFC Georef: IfcMapConversion carries only a
 * CRS name, so putting WKT there would leak into IFC exports. Instead it
 * is held here in memory (get/set below) and saved with the project as
 * `crsWkt`, next to `georef` (see src/modules/projects/projects.ts) —
 * the same ownership rule: an older document without one clears the
 * previous project's WKT. It is only used to resolve lon/lat; the survey
 * position never depends on it.
 */
let currentCrsWkt: string | undefined;

/** The project's optional CRS WKT (.prj text), or undefined when none is set. */
export function getCrsWkt(): string | undefined { return currentCrsWkt; }

/** Set the CRS WKT (empty / undefined clears it). Throws when the text is not readable WKT. */
export function setCrsWkt(wkt?: string): void {
  if (wkt === undefined || wkt === null || !String(wkt).trim()) { currentCrsWkt = undefined; return; }
  const parsed = parseCrs(String(wkt));
  if (!isCrs(parsed)) throw new Error(`CRS WKT could not be read: ${parsed.error}`);
  currentCrsWkt = String(wkt);
}

/**
 * Restore from a saved project document; invalid data is ignored and
 * reported rather than trusted (same pattern as restoreGeoref). A document
 * without the field (older project) clears the previous project's WKT.
 */
export function restoreCrsWkt(raw: unknown): { restored: boolean; reason?: string } {
  if (raw == null || raw === "") { currentCrsWkt = undefined; return { restored: false }; }
  if (typeof raw !== "string" || !raw.trim()) {
    currentCrsWkt = undefined;
    return { restored: false, reason: "Saved CRS WKT was not text." };
  }
  const parsed = parseCrs(raw);
  if (!isCrs(parsed)) {
    currentCrsWkt = undefined;
    return { restored: false, reason: `Saved CRS WKT could not be read: ${parsed.error}` };
  }
  currentCrsWkt = raw;
  return { restored: true };
}

/**
 * Build a CoordinateSystemSetup from the project's live state: the
 * georeference, the Project Base Point / Survey Point, the true-north
 * angle, and the optional CRS WKT. Used by the point inspector dialog
 * and by GIS import, so both read the same setup.
 */
export function setupFromLiveState(): CoordinateSystemSetup {
  const wkt = getCrsWkt();
  return {
    georef: getGeoref(),
    basePoint: getProjectBasePoint(),
    surveyPoint: getSurveyPoint(),
    trueNorthAngleDeg: getNorthState().trueNorthAngle,
    ...(wkt ? { crsWkt: wkt } : {}),
  };
}

/* ───────────────────────────── helpers ───────────────────────────── */

const DEG = Math.PI / 180;
const norm360 = (deg: number): number => ((deg % 360) + 360) % 360;
const isFiniteNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const unitLabel = (u: Georef["unit"]): string => (u === "metre" ? "metre" : u === "foot" ? "foot" : "US survey foot");

/** True when a Project Base Point / Survey Point has actually been set (anything off its defaults). */
export function baseSurveyIsSet(setup: CoordinateSystemSetup): boolean {
  const b = setup.basePoint, s = setup.surveyPoint;
  return b.easting !== 0 || b.northing !== 0 || b.elevation !== 0 || b.angleToNorth !== 0
    || s.surveyEasting !== 0 || s.surveyNorthing !== 0 || s.surveyElevation !== 0;
}

/**
 * Base/survey route, with the setup's own points. This is projectToSurvey's
 * formula (src/modules/project-base-point/types.ts) applied to explicit
 * values: rotate the point about the Project Base Point by angleToNorth,
 * then add the Survey Point. angleToNorth is clockwise from project north.
 */
function baseSurveyPosition(setup: CoordinateSystemSetup, x: number, y: number, z: number): SurveyPosition {
  const b = setup.basePoint, s = setup.surveyPoint;
  const a = b.angleToNorth * DEG, cos = Math.cos(a), sin = Math.sin(a);
  const dx = x - b.easting, dz = z - b.northing;
  return {
    easting: s.surveyEasting + dx * cos - dz * sin,
    northing: s.surveyNorthing + dx * sin + dz * cos,
    elevation: y - b.elevation + s.surveyElevation,
    unit: "metre",
    source: "Project Base Point / Survey Point",
  };
}

/** Georeference route: IfcMapConversion (rotation CCW from grid east — see the header). */
function georefPosition(g: Georef, x: number, y: number, z: number): SurveyPosition {
  const rot = (g.rotationDeg ?? 0) * DEG, cos = Math.cos(rot), sin = Math.sin(rot), scale = g.scale ?? 1;
  return {
    easting: g.eastings + scale * (x * cos - z * sin),
    northing: g.northings + scale * (x * sin + z * cos),
    elevation: g.orthogonalHeight + scale * y,
    unit: unitLabel(g.unit),
    source: `Georeference (${g.crsName})`,
  };
}

/** Inverse of baseSurveyPosition: survey (metres) → model. Same rotation, opposite sign. */
function baseSurveyToModel(setup: CoordinateSystemSetup, e: number, n: number, h: number): ModelPoint {
  const b = setup.basePoint, s = setup.surveyPoint;
  const a = -b.angleToNorth * DEG, cos = Math.cos(a), sin = Math.sin(a);
  const dx = e - s.surveyEasting, dz = n - s.surveyNorthing;
  return [
    b.easting + dx * cos - dz * sin,
    h - s.surveyElevation + b.elevation,
    b.northing + dx * sin + dz * cos,
  ];
}

/** Inverse of georefPosition: survey (in the Georef's unit) → model. */
function georefToModel(g: Georef, e: number, n: number, h: number): ModelPoint {
  const rot = (g.rotationDeg ?? 0) * DEG, cos = Math.cos(rot), sin = Math.sin(rot), scale = g.scale ?? 1;
  const u = (e - g.eastings) / scale, v = (n - g.northings) / scale;
  return [u * cos + v * sin, (h - g.orthogonalHeight) / scale, -u * sin + v * cos];
}

/* ───────────────────────────── validation ───────────────────────────── */

/** Every reason this setup cannot be used. Empty means valid. */
export function validateSetup(setup: CoordinateSystemSetup | null | undefined): string[] {
  const out: string[] = [];
  if (!setup || typeof setup !== "object") return ["Coordinate system setup was not provided."];
  if (setup.georef !== null && setup.georef !== undefined) {
    for (const p of validateGeoref(setup.georef)) out.push(`georef.${p.field}: ${p.message}`);
  } else if (setup.georef !== null) {
    out.push("georef: must be a coordinate system object or null.");
  }
  const checkPoint = (label: string, p: unknown, fields: string[]) => {
    if (!p || typeof p !== "object") { out.push(`${label}: must be an object.`); return; }
    for (const f of fields) if (!isFiniteNum((p as Record<string, unknown>)[f])) out.push(`${label}.${f}: must be a finite number.`);
  };
  checkPoint("basePoint", setup.basePoint, ["easting", "northing", "elevation", "angleToNorth"]);
  checkPoint("surveyPoint", setup.surveyPoint, ["surveyEasting", "surveyNorthing", "surveyElevation"]);
  if (!isFiniteNum(setup.trueNorthAngleDeg)) out.push("trueNorthAngleDeg: must be a finite number.");
  if (setup.crsWkt !== undefined && (typeof setup.crsWkt !== "string" || !setup.crsWkt.trim())) {
    out.push("crsWkt: must be non-empty WKT text when provided.");
  }
  return out;
}

/* ───────────────────────────── CRS resolution for lon/lat ───────────────────────────── */

const NO_USABLE_CRS = "No usable CRS for lon/lat: provide a .prj/WKT or use a UTM / Web Mercator EPSG code.";

interface WorldCrs {
  crs: Crs | null;
  /** True for a geographic CRS (lon/lat are the E/N values). */
  geographic: boolean;
  crsName: string;
  source: string;
  error?: string;
}

function utmCrs(zone: number, north: boolean): Crs {
  return {
    name: `WGS 84 / UTM zone ${zone}${north ? "N" : "S"}`,
    kind: "projected", projection: "tm", unit: { name: "metre", toMetre: 1 },
    ellipsoid: { a: 6378137, f: 1 / 298.257223563 }, datumName: "WGS 84",
    p: { lat0: 0, lon0: (zone * 6 - 183) * DEG, k0: 0.9996, fe: 500000, fn: north ? 0 : 10000000, sp1: 0, sp2: 0 },
    supported: true,
  };
}

function webMercatorCrs(): Crs {
  return {
    name: "WGS 84 / Pseudo-Mercator",
    kind: "projected", projection: "merc", unit: { name: "metre", toMetre: 1 },
    ellipsoid: { a: 6378137, f: 0 }, datumName: "WGS 84",
    p: { lat0: 0, lon0: 0, k0: 1, fe: 0, fn: 0, sp1: 0, sp2: 0 },
    supported: true,
  };
}

const parseEpsg = (name: string | undefined): number | null => {
  if (!name) return null;
  const m = /^\s*EPSG:(\d+)\s*$/i.exec(name.trim());
  return m ? Number(m[1]) : null;
};

/** Resolve the CRS lon/lat comes from, in the order the task specifies. Never guesses. */
function resolveWorldCrs(setup: CoordinateSystemSetup): WorldCrs {
  if (setup.crsWkt !== undefined) {
    const parsed = parseCrs(setup.crsWkt);
    if (!isCrs(parsed)) return { crs: null, geographic: false, crsName: setup.georef?.crsName ?? "WKT", source: "supplied WKT", error: `Could not read the CRS from the supplied WKT: ${parsed.error}` };
    if (parsed.kind === "geographic") return { crs: parsed, geographic: true, crsName: parsed.name, source: "supplied WKT" };
    if (!parsed.supported) return { crs: parsed, geographic: false, crsName: parsed.name, source: "supplied WKT", error: `CRS "${parsed.name}" uses ${parsed.methodName ?? "an unsupported projection"} which is not implemented: lon/lat cannot be computed from it.` };
    return { crs: parsed, geographic: false, crsName: parsed.name, source: "supplied WKT" };
  }
  const epsg = parseEpsg(setup.georef?.crsName);
  if (epsg !== null) {
    if (epsg >= 32601 && epsg <= 32660) return { crs: utmCrs(epsg - 32600, true), geographic: false, crsName: setup.georef!.crsName, source: "EPSG code" };
    if (epsg >= 32701 && epsg <= 32760) return { crs: utmCrs(epsg - 32700, false), geographic: false, crsName: setup.georef!.crsName, source: "EPSG code" };
    if (epsg === 3857) return { crs: webMercatorCrs(), geographic: false, crsName: setup.georef!.crsName, source: "EPSG code" };
    if (epsg === 4326) return { crs: null, geographic: true, crsName: setup.georef!.crsName, source: "EPSG code" };
  }
  return { crs: null, geographic: false, crsName: setup.georef?.crsName ?? "", source: "", error: NO_USABLE_CRS };
}

/* ───────────────────────────── project CRS (reprojection target) ───────────────────────────── */

export interface ProjectCrsResult {
  /** The project's map CRS, or null when it cannot be determined. */
  crs: Crs | null;
  /** Name of the project CRS for messages ("" when unknown). */
  crsName: string;
  /** Where the CRS came from: "supplied WKT" or "EPSG code". */
  source: string;
  /** Why the project CRS could not be determined, when crs is null. */
  error?: string;
}

/**
 * Resolve the project's map CRS — the target that imported GIS files are
 * reprojected into. Same sources as resolveWorldCrs (supplied WKT first,
 * then a UTM / Web Mercator / geographic EPSG code in the georeference),
 * but it returns a Crs object for geographic CRSs too, so callers can
 * reproject into them. A project with neither a WKT nor a usable EPSG
 * code has no determinable CRS: its map coordinates are still usable
 * through the base/survey route, but nothing can be reprojected into it.
 */
export function resolveProjectCrs(setup: CoordinateSystemSetup): ProjectCrsResult {
  const resolved = resolveWorldCrs(setup);
  if (resolved.error) return { crs: null, crsName: resolved.crsName, source: resolved.source, error: resolved.error };
  if (resolved.geographic) {
    return {
      crs: resolved.crs ?? geographicCrs(resolved.crsName || "WGS 84"),
      crsName: resolved.crsName || "WGS 84", source: resolved.source,
    };
  }
  if (resolved.crs) return { crs: resolved.crs, crsName: resolved.crsName, source: resolved.source };
  return { crs: null, crsName: resolved.crsName, source: resolved.source, error: NO_USABLE_CRS };
}

/* ───────────────────────────── inspect ───────────────────────────── */

/**
 * Show one model point in every frame at once.
 * Throws an Error joining the problems when the setup (or the point) is invalid.
 */
export function inspectPoint(setup: CoordinateSystemSetup, point: ModelPoint): PointInspection {
  const problems = validateSetup(setup);
  if (!Array.isArray(point) || point.length !== 3 || !point.every(isFiniteNum)) {
    problems.push("point: must be [x, y, z] with finite numbers (metres).");
  }
  if (problems.length) throw new Error(problems.join(" "));
  const [x, y, z] = point;
  const b = setup.basePoint;
  const dx = x - b.easting, dy = y - b.elevation, dz = z - b.northing;
  const horizontalDistance = Math.hypot(dx, dz);
  const bearingProjectNorth = bearingOfDirection(dx, dz, 0);
  const bearingTrueNorth = bearingOfDirection(dx, dz, setup.trueNorthAngleDeg);

  const notes: string[] = [];
  const survey: PointInspection["survey"] = { viaBaseSurvey: null, viaGeoref: null, discrepancyM: null };
  if (setup.georef) {
    survey.viaGeoref = georefPosition(setup.georef, x, y, z);
  } else {
    survey.viaGeorefReason = "No project coordinate system (georeference) is set.";
  }
  if (baseSurveyIsSet(setup)) {
    survey.viaBaseSurvey = baseSurveyPosition(setup, x, y, z);
  } else {
    survey.viaBaseSurveyReason = "No Project Base Point or Survey Point is set (both are at their defaults).";
  }
  if (survey.viaGeoref && survey.viaBaseSurvey) {
    const g = setup.georef!;
    const toM = UNIT_TO_METRE[g.unit];
    const dE = survey.viaGeoref.easting * toM - survey.viaBaseSurvey.easting;
    const dN = survey.viaGeoref.northing * toM - survey.viaBaseSurvey.northing;
    survey.discrepancyM = Math.hypot(dE, dN);
    if (survey.discrepancyM > 0.01) {
      notes.push(`Warning: the base/survey route and the georeference route disagree by ${survey.discrepancyM.toFixed(3)} m in E/N — check the Project Base Point, Survey Point and georeference before trusting the map position.`);
    } else {
      notes.push(`The base/survey route and the georeference route agree within ${survey.discrepancyM.toFixed(3)} m in E/N.`);
    }
    const dH = Math.abs(survey.viaGeoref.elevation * toM - survey.viaBaseSurvey.elevation);
    if (dH > 0.01) notes.push(`The two routes disagree by ${dH.toFixed(3)} m in height.`);
  }

  // World: prefer the georeference route (the IFC map conversion, authoritative for export);
  // fall back to the base/survey route when there is no georeference.
  let world: WorldPosition | null = null;
  let worldReason: string | undefined;
  const forWorld = survey.viaGeoref ?? survey.viaBaseSurvey;
  const forWorldUnitToM = survey.viaGeoref && setup.georef ? UNIT_TO_METRE[setup.georef.unit] : 1;
  if (!forWorld) {
    worldReason = "No map position is available: set a project coordinate system or a Project Base Point / Survey Point.";
  } else {
    const resolved = resolveWorldCrs(setup);
    if (resolved.error) {
      worldReason = resolved.error;
    } else if (resolved.geographic) {
      world = { lon: forWorld.easting, lat: forWorld.northing, height: forWorld.elevation * forWorldUnitToM, crsName: resolved.crsName, source: resolved.source };
    } else if (resolved.crs) {
      try {
        const eInCrs = (forWorld.easting * forWorldUnitToM) / resolved.crs.unit.toMetre;
        const nInCrs = (forWorld.northing * forWorldUnitToM) / resolved.crs.unit.toMetre;
        const ll = unproject(resolved.crs, eInCrs, nInCrs);
        world = { lon: ll.lon, lat: ll.lat, height: forWorld.elevation * forWorldUnitToM, crsName: resolved.crsName, source: resolved.source };
        for (const c of crsCaveats(resolved.crs)) notes.push(c);
      } catch (e) {
        worldReason = `Lon/lat could not be computed from the survey position: ${e instanceof Error ? e.message : String(e)}`;
      }
    }
  }

  const hasGeoref = setup.georef !== null;
  const hasBaseSurvey = baseSurveyIsSet(setup);
  const status: PointStatus = world ? "complete" : hasGeoref || hasBaseSurvey ? "partial" : "not-georeferenced";
  if (worldReason) notes.push(worldReason);
  if (setup.georef?.scale !== undefined && setup.georef.scale !== 1) {
    notes.push(`The georeference applies a scale of ${setup.georef.scale}: model lengths are multiplied by it to reach map lengths.`);
  }
  if (setup.georef?.rotationDeg) {
    notes.push(`The georeference rotates the model ${setup.georef.rotationDeg}° counter-clockwise from grid east.`);
  }
  if (Math.abs(b.angleToNorth - setup.trueNorthAngleDeg) > 1e-9) {
    notes.push(`The Project Base Point angle to north (${b.angleToNorth}°) and the true-north angle (${setup.trueNorthAngleDeg}°) disagree — the survey route uses the base-point angle, bearings use the true-north angle.`);
  }
  notes.push("GIS layers are placed at their true model position when a project coordinate system is set (see placeLayerOrLocal in gis-core.ts); without one they are centred on their own bounding box, not georeferenced to the model.");
  notes.push("No datum shift is applied: positions are reported in the CRS's own datum, treated as WGS84 for lon/lat.");

  return {
    model: { x, y, z },
    project: { dx, dy, dz },
    fromProjectOrigin: { horizontalDistance, bearingProjectNorth, bearingTrueNorth, distanceFromModelOrigin: Math.hypot(x, y, z) },
    survey,
    world,
    ...(worldReason ? { worldReason } : {}),
    status,
    notes,
    crsName: world?.crsName ?? setup.georef?.crsName ?? null,
  };
}

/* ───────────────────────────── inverses ───────────────────────────── */

/**
 * Survey position → model coordinates.
 * The georeference route is preferred when present: it is the IfcMapConversion
 * that IFC export writes, so it is the authoritative map conversion. Without
 * a georeference the base/survey route is used. E/N/H are in the Georef's
 * unit when a georeference is present, otherwise in metres.
 * Throws when neither route is available, or the inputs are invalid.
 */
export function surveyToModel(setup: CoordinateSystemSetup, easting: number, northing: number, elevation: number): ModelPoint {
  const problems = validateSetup(setup);
  if (![easting, northing, elevation].every(isFiniteNum)) problems.push("survey position: easting, northing and elevation must be finite numbers.");
  if (problems.length) throw new Error(problems.join(" "));
  if (setup.georef) return georefToModel(setup.georef, easting, northing, elevation);
  if (baseSurveyIsSet(setup)) return baseSurveyToModel(setup, easting, northing, elevation);
  throw new Error("No project coordinate system or Project Base Point / Survey Point is set, so a survey position cannot be converted to model coordinates.");
}

/**
 * WGS84 lon/lat → model coordinates. `height` is in metres; when omitted the
 * height of the model origin is used (the georeference's orthogonal height,
 * or the Survey Point elevation for the base/survey route).
 * Throws when no usable CRS is known, or the inputs are invalid.
 */
export function worldToModel(setup: CoordinateSystemSetup, lon: number, lat: number, height?: number): ModelPoint {
  const problems = validateSetup(setup);
  if (!isFiniteNum(lon) || lon < -180 || lon > 180) problems.push("lon: must be a finite longitude between -180 and 180.");
  if (!isFiniteNum(lat) || lat < -90 || lat > 90) problems.push("lat: must be a finite latitude between -90 and 90.");
  if (height !== undefined && !isFiniteNum(height)) problems.push("height: must be a finite number in metres when provided.");
  if (problems.length) throw new Error(problems.join(" "));
  const resolved = resolveWorldCrs(setup);
  if (resolved.error) throw new Error(resolved.error);
  const surveyUnitToM = setup.georef ? UNIT_TO_METRE[setup.georef.unit] : 1;
  let e: number, n: number;
  if (resolved.geographic) {
    e = lon; n = lat;
  } else if (resolved.crs) {
    const p = project(resolved.crs, lon, lat);
    e = (p.x * resolved.crs.unit.toMetre) / surveyUnitToM;
    n = (p.y * resolved.crs.unit.toMetre) / surveyUnitToM;
  } else {
    throw new Error(NO_USABLE_CRS);
  }
  const h = height !== undefined
    ? height / surveyUnitToM
    : setup.georef
      ? setup.georef.orthogonalHeight
      : setup.surveyPoint.surveyElevation;
  return surveyToModel(setup, e, n, h);
}

/* ───────────────────────────── report ───────────────────────────── */

const f3 = (v: number): string => (Object.is(v, -0) ? "0.000" : v.toFixed(3));
const f6 = (v: number): string => (Object.is(v, -0) ? "0.000000" : v.toFixed(6));
const f2 = (v: number): string => (Object.is(v, -0) ? "0.00" : v.toFixed(2));

/** Multi-line human-readable report of every frame, for a UI panel to display directly. */
export function formatPointReport(r: PointInspection): string {
  const lines: string[] = [];
  lines.push("Point coordinate system");
  lines.push(`Model (internal origin): x ${f3(r.model.x)} m east, y ${f3(r.model.y)} m up, z ${f3(r.model.z)} m north.`);
  lines.push(`Project (relative to the Project Base Point): ${f3(r.project.dx)} m east, ${f3(r.project.dy)} m up, ${f3(r.project.dz)} m north.`);
  lines.push(`From project origin: ${f3(r.fromProjectOrigin.horizontalDistance)} m away horizontally, bearing ${f2(r.fromProjectOrigin.bearingProjectNorth)}° from project north, ${f2(r.fromProjectOrigin.bearingTrueNorth)}° from true north; ${f3(r.fromProjectOrigin.distanceFromModelOrigin)} m from the model origin.`);
  if (r.survey.viaGeoref) {
    const s = r.survey.viaGeoref;
    lines.push(`Survey (map) via georeference: E ${f3(s.easting)} / N ${f3(s.northing)} / H ${f3(s.elevation)} ${s.unit}${r.crsName ? ` (${r.crsName})` : ""}.`);
  } else {
    lines.push(`Survey (map) via georeference: not available — ${r.survey.viaGeorefReason ?? "no georeference is set."}`);
  }
  if (r.survey.viaBaseSurvey) {
    const s = r.survey.viaBaseSurvey;
    lines.push(`Survey (map) via Project Base Point / Survey Point: E ${f3(s.easting)} / N ${f3(s.northing)} / H ${f3(s.elevation)} ${s.unit}.`);
  } else {
    lines.push(`Survey (map) via Project Base Point / Survey Point: not available — ${r.survey.viaBaseSurveyReason ?? "no base/survey point is set."}`);
  }
  if (r.survey.discrepancyM !== null) {
    lines.push(`Survey routes agree within ${f3(r.survey.discrepancyM)} m in E/N${r.survey.discrepancyM > 0.01 ? " — WARNING: the routes disagree by more than 10 mm." : "."}`);
  }
  if (r.world) {
    lines.push(`World (WGS84 lon/lat): ${f6(r.world.lon)}°, ${f6(r.world.lat)}°${r.world.height !== null ? `, height ${f3(r.world.height)} m` : ""} (${r.world.crsName}, ${r.world.source}).`);
  } else {
    lines.push(`World (WGS84 lon/lat): not available — ${r.worldReason ?? "no usable CRS."}`);
  }
  lines.push(`Status: ${r.status === "complete" ? "complete — the point is placed in the world." : r.status === "partial" ? "partial — the point is placed on the map, but not in the world (no lon/lat)." : "not georeferenced — set a project coordinate system or a Project Base Point / Survey Point."}`);
  if (r.notes.length) {
    lines.push("Notes:");
    for (const note of r.notes) lines.push(`- ${note}`);
  }
  return lines.join("\n");
}
