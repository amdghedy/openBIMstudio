/**
 * Spot annotations (Batch 5 Wave 2) — spot elevation, spot
 * coordinate and spot slope, live-bound.
 *
 * Before this wave the Plan Workspace spot tools froze their label at
 * placement (`label: "EL 3000"` stored on the record, no reference,
 * not even an undo step): move the element, change the level, and the
 * drawing kept stating the old number as if it were true. Spot
 * coordinate reported model X/Z even in a georeferenced project, so
 * the one annotation whose job is to state where a point sits in the
 * world stated it in the wrong frame without saying so. Slope froze
 * the same way.
 *
 * The contract now, on every surface (Plan Workspace canvas, Views
 * panel, sheet, SVG, PDF, batch plot — all project the same record):
 *
 *  - a spot bound to an element reads that element's position and
 *    elevation at render time; a spot bound to a level reads the
 *    level's elevation (plus its stored offset above the level);
 *  - a spot whose element/level is gone is marked orphaned ("?" in
 *    the warning colour, the dimension contract), never printed with
 *    its placement value as a clean number;
 *  - a free spot (picked on empty plan) is bound to its level, so a
 *    level change still moves its elevation honestly; a legacy record
 *    with no binding at all keeps its stored label but is marked
 *    stale ("~" prefix) because nothing can prove it current;
 *  - spot coordinate reports survey Northing/Easting/elevation when
 *    the project is georeferenced (georeference or Project Base
 *    Point / Survey Point, via the GIS point-coordinate system) and
 *    model X/Z explicitly labelled "(model)" when it is not;
 *  - spot slope recomputes from the element's live endpoints /
 *    slope property; a run flattened since placement reads 0.00%,
 *    not the slope it used to have.
 *
 * VG: spot annotations are dimension records, so they draw under the
 * Dimensions annotation category on every surface (documented reuse
 * rather than a new Spot category — hiding Dimensions hides spots,
 * exactly as it hides ordinate/chain dimensions).
 *
 * Pure: the survey lookup is injected (setSpotSurveyLookup, the
 * setPlanGridLookup pattern) so this module never imports the GIS
 * stores; annotation-layer registers the real lookup.
 */

export interface SpotSurveyPosition {
  easting: number;
  northing: number;
  elevation: number;
  /** Unit of the three values ("metre", "foot", "US survey foot"). */
  unit: string;
  source: string;
}

export type SpotSurveyLookup = (
  x: number, y: number, z: number,
) => SpotSurveyPosition | null;

let registeredSurveyLookup: SpotSurveyLookup | null = null;
export function setSpotSurveyLookup(fn: SpotSurveyLookup | null): void {
  registeredSurveyLookup = fn;
}

/** Survey position of a model point, or null when the project has no
 *  georeference / base-survey setup (or the lookup is unregistered). */
export function spotSurveyAt(
  x: number, y: number, z: number,
  lookup: SpotSurveyLookup | null = registeredSurveyLookup,
): SpotSurveyPosition | null {
  if (!lookup) return null;
  try {
    const s = lookup(x, y, z);
    if (!s || ![s.easting, s.northing, s.elevation].every(Number.isFinite)) return null;
    return s;
  } catch {
    return null;
  }
}

/** Marker for a legacy unbound spot label that nothing can verify. */
export const STALE_SPOT_PREFIX = "~";

/**
 * Spot elevation label from a live elevation (metres), formatted by
 * the dimension type's formatter. Elevation is model elevation; the
 * survey height belongs to spot coordinate, which states its frame.
 */
export function spotElevationLabel(
  elevM: number,
  fmt: (metres: number) => string,
): string {
  return `EL ${fmt(elevM)}`;
}

/**
 * Spot coordinate label. Georeferenced: "N <northing> E <easting>
 * EL <height>" in the survey unit (metres to 3 dp — the survey
 * convention, independent of the dimension type's paper units; feet
 * carry their unit so the number cannot be misread as metres).
 * Not georeferenced: model coordinates, labelled as model.
 */
export function spotCoordinateLabel(
  x: number, y: number, z: number,
  fmt: (metres: number) => string,
  survey: SpotSurveyPosition | null,
): string {
  if (survey) {
    const dp = survey.unit === "metre" ? 3 : 2;
    const unit = survey.unit === "metre" ? "" : ` ${survey.unit === "foot" ? "ft" : "US ft"}`;
    return `N ${survey.northing.toFixed(dp)}  E ${survey.easting.toFixed(dp)}  EL ${survey.elevation.toFixed(dp)}${unit}`;
  }
  return `X ${fmt(x)}  Z ${fmt(z)}  EL ${fmt(y)} (model)`;
}

/** Slope label: direction arrow, percent, 1:N ratio. A flat run
 *  reads 0.00% with no ratio — never the slope it was placed with. */
export function spotSlopeLabel(percent: number): string {
  if (!Number.isFinite(percent) || Math.abs(percent) < 1e-9) return "→ 0.00%";
  const arrow = percent > 0 ? "↗" : "↘";
  const ratio = Math.round(100 / Math.abs(percent));
  return `${arrow} ${Math.abs(percent).toFixed(2)}%  1:${ratio}`;
}

export interface SpotSlope {
  percent: number;
  x1: number; z1: number; x2: number; z2: number;
}

/**
 * Live slope of an element, or null when the element carries no
 * slope data at all. Unlike annotate-distinctions' slopeOfElement
 * (placement: only sloped runs qualify), a run flattened after
 * placement still resolves here with percent 0, so its annotation
 * updates instead of freezing or vanishing.
 */
export function spotSlopeOfElement(el: any): SpotSlope | null {
  const p = el?.params ?? {};
  if (p.start && p.end) {
    const horiz = Math.hypot(p.end[0] - p.start[0], p.end[1] - p.start[1]);
    if (p.endElevation != null && horiz > 1e-9) {
      const rise = Number(p.endElevation) - Number(p.elevation ?? 0);
      return {
        percent: (rise / horiz) * 100,
        x1: Number(p.start[0]), z1: Number(p.start[1]),
        x2: Number(p.end[0]), z2: Number(p.end[1]),
      };
    }
    return null;
  }
  const pct = el?.properties?.slope;
  if (pct != null && Number.isFinite(Number(pct))) {
    const dirDeg = Number(el?.properties?.slopeDirection ?? 0);
    const dir = (dirDeg * Math.PI) / 180;
    const a = p.point
      ? { x: Number(p.point[0]), z: Number(p.point[1]) }
      : Array.isArray(p.polygon) && p.polygon.length
        ? {
            x: p.polygon.reduce((s: number, v: any) => s + Number(v[0]), 0) / p.polygon.length,
            z: p.polygon.reduce((s: number, v: any) => s + Number(v[1]), 0) / p.polygon.length,
          }
        : { x: 0, z: 0 };
    const half = 0.5;
    return {
      percent: Number(pct),
      x1: a.x - Math.cos(dir) * half, z1: a.z - Math.sin(dir) * half,
      x2: a.x + Math.cos(dir) * half, z2: a.z + Math.sin(dir) * half,
    };
  }
  return null;
}

/** Live position + elevation of an element a spot was picked on. */
export function spotElementPoint(el: any): { x: number; z: number; elev: number } | null {
  const p = el?.params;
  if (!p) return null;
  if (p.point) {
    return {
      x: Number(p.point[0]), z: Number(p.point[1]),
      elev: Number(p.elevation ?? p.point[2] ?? 0),
    };
  }
  if (p.start && p.end) {
    return {
      x: (Number(p.start[0]) + Number(p.end[0])) / 2,
      z: (Number(p.start[1]) + Number(p.end[1])) / 2,
      elev: Number(p.elevation ?? 0),
    };
  }
  if (Array.isArray(p.polygon) && p.polygon.length) {
    return {
      x: p.polygon.reduce((s: number, v: any) => s + Number(v[0]), 0) / p.polygon.length,
      z: p.polygon.reduce((s: number, v: any) => s + Number(v[1]), 0) / p.polygon.length,
      elev: Number(p.elevation ?? 0),
    };
  }
  return null;
}

/** The binding fields a plan spot/slope record carries (Wave 2). */
export interface PlanSpotBinding {
  /** Element the spot was picked on; position+elevation follow it. */
  spotElementId?: string;
  /** Level a free spot is bound to; elevation follows the level. */
  spotLevelId?: string;
  /** Offset above the bound level, metres (placement cut offset). */
  spotLevelOffset?: number;
  /** Element whose live slope a slope record reports. */
  slopeElementId?: string;
}

export interface SpotLevelLike { id: string; elevation: number; name?: string }

export interface ResolvedSpot {
  x: number;
  z: number;
  elev: number;
  /** Bound element/level is gone: mark, never print the old value. */
  orphaned: boolean;
  /** Legacy record with no binding: stored value, unverifiable. */
  stale: boolean;
  /** What the spot is bound to, for properties/UI honesty. */
  boundTo: "element" | "level" | "free" | "legacy";
}

/**
 * Resolve a plan spot record against the live elements and levels.
 * `stored` is the record's placement point/value — used only for a
 * free/legacy spot's position and a legacy spot's elevation.
 */
export function resolvePlanSpot(
  binding: PlanSpotBinding,
  stored: { x: number; z: number; elev?: number },
  elements: readonly any[],
  levels: readonly SpotLevelLike[],
): ResolvedSpot {
  if (binding.spotElementId) {
    const el = elements.find((e) => String(e?.id) === String(binding.spotElementId));
    const pt = el ? spotElementPoint(el) : null;
    if (!pt) {
      return { x: stored.x, z: stored.z, elev: stored.elev ?? 0, orphaned: true, stale: false, boundTo: "element" };
    }
    return { ...pt, orphaned: false, stale: false, boundTo: "element" };
  }
  if (binding.spotLevelId) {
    const level = levels.find((l) => String(l.id) === String(binding.spotLevelId));
    if (!level) {
      return { x: stored.x, z: stored.z, elev: stored.elev ?? 0, orphaned: true, stale: false, boundTo: "level" };
    }
    return {
      x: stored.x, z: stored.z,
      elev: Number(level.elevation) + (binding.spotLevelOffset ?? 0),
      orphaned: false, stale: false, boundTo: "level",
    };
  }
  // No binding: a record placed by this wave always binds (element or
  // level), so unbound means legacy. Its stored label/value may be
  // right, but nothing can prove it — stale, not orphaned.
  return {
    x: stored.x, z: stored.z, elev: stored.elev ?? 0,
    orphaned: false, stale: true, boundTo: "legacy",
  };
}

/**
 * The label a plan spot record prints, live. Orphaned reads the
 * orphan mark; legacy keeps its stored label behind the stale
 * prefix (recomputing a coordinate from stored x/z is still honest
 * for position, but its elevation was frozen, so the whole label
 * stays marked); bound spots recompute from live geometry/level and
 * the survey frame when set.
 */
export function planSpotLabel(
  style: "elevation" | "coordinate",
  binding: PlanSpotBinding,
  stored: { x: number; z: number; elev?: number; label?: string },
  elements: readonly any[],
  levels: readonly SpotLevelLike[],
  fmt: (metres: number) => string,
  surveyLookup: SpotSurveyLookup | null = registeredSurveyLookup,
  orphanText = "?",
): { text: string; resolved: ResolvedSpot } {
  const resolved = resolvePlanSpot(binding, stored, elements, levels);
  if (resolved.orphaned) return { text: orphanText, resolved };
  if (resolved.stale) {
    const legacy = stored.label
      ?? (style === "elevation"
        ? spotElevationLabel(resolved.elev, fmt)
        : spotCoordinateLabel(resolved.x, resolved.elev, resolved.z, fmt, null));
    return { text: STALE_SPOT_PREFIX + legacy, resolved };
  }
  const text = style === "elevation"
    ? spotElevationLabel(resolved.elev, fmt)
    : spotCoordinateLabel(
        resolved.x, resolved.elev, resolved.z, fmt,
        spotSurveyAt(resolved.x, resolved.elev, resolved.z, surveyLookup),
      );
  return { text, resolved };
}

/**
 * The label + endpoints a plan slope record prints, live from its
 * element. Legacy slope records (no element id) keep their stored
 * label behind the stale prefix; a deleted element orphans.
 */
export function planSlopeLabel(
  binding: PlanSpotBinding,
  stored: { label?: string },
  elements: readonly any[],
  orphanText = "?",
): { text: string; slope: SpotSlope | null; orphaned: boolean; stale: boolean } {
  if (!binding.slopeElementId) {
    return {
      text: STALE_SPOT_PREFIX + (stored.label ?? spotSlopeLabel(0)),
      slope: null, orphaned: false, stale: true,
    };
  }
  const el = elements.find((e) => String(e?.id) === String(binding.slopeElementId));
  const slope = el ? spotSlopeOfElement(el) : null;
  if (!slope) return { text: orphanText, slope: null, orphaned: true, stale: false };
  return { text: spotSlopeLabel(slope.percent), slope, orphaned: false, stale: false };
}
