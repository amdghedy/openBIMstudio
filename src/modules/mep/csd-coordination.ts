/**
 * CSD coordination — from authored MEP runs to a packed cross-section, and
 * back to the moves that put them there.
 *
 * The search itself lives in csd-packing.ts (bounded deterministic packing).
 * This module owns the part that makes it usable on a real model:
 *
 *   - it picks ONE section frame from the runs' plan axes (the longest run
 *     sets the axis, so the section is a real corridor cross-section),
 *   - it measures every parallel run in that frame (lateral position across
 *     the section, elevation up it),
 *   - it builds the solver request from the runs' own sizes, with the
 *     clearance the engineer typed in, and
 *   - it turns a chosen arrangement into per-run plan/elevation DELTAS.
 *
 * Deltas, not absolute targets: the app's elevation datum (centreline vs
 * base) and the direction of the section's lateral axis cancel out, so a run
 * moves by exactly the amount the arrangement asks for.
 *
 * Runs that do not share the frame axis are reported, never silently moved.
 *
 * Pure: no DOM, no three.js, no ctx. Metres and radians-free plan vectors.
 */
import {
  optimizeCsdPacking,
  arrangementSatisfies,
  type CsdPlacement,
  type CsdPackingCandidate,
  type CsdPackingRequest,
  type CsdPackingResult,
  type CsdSectionBoundary,
  type CsdServiceItem,
} from "./csd-packing";

export interface CsdRunInput {
  id: string;
  label: string;
  /** Authoring element type: duct | pipe | cable-tray | conduit. */
  type: string;
  /** Declared system, when the run carries one. */
  system: string;
  /** Cross-section width and height in metres. */
  width: number;
  height: number;
  /** Plan endpoints as [x, z]. */
  start: [number, number];
  end: [number, number];
  /** The run's own elevation datum (whatever the app uses — only deltas leave here). */
  elevation: number;
}

export interface CsdSectionFrame {
  /** Unit plan direction shared by the coordinated runs. */
  axis: [number, number];
  /** Unit plan direction across the section. */
  lateral: [number, number];
  /** Lateral coordinate that maps to section x = 0. */
  baseLateral: number;
  /** Elevation that maps to section y = 0. */
  baseElevation: number;
}

export interface CsdSkippedRun {
  id: string;
  label: string;
  reason: string;
}

export interface CsdCoordinationOptions {
  /** Section width × height. Omitted → a boundary that fits one row of the runs. */
  boundary?: CsdSectionBoundary;
  /** Clearance kept between any two services, metres. */
  clearance?: number;
  /** Clearance kept from the section edges, metres. */
  edgeClearance?: number;
  verticalPreference?: "top" | "bottom" | "none";
  gridSize?: number;
  maxSolutions?: number;
  /** Runs whose axis is further than this from the frame axis are skipped. Default 0.9 (≈25°). */
  minAxisDot?: number;
}

export interface CsdRunMove {
  id: string;
  label: string;
  /** Plan translation to apply. */
  dx: number;
  dz: number;
  /** Elevation change to apply. */
  dy: number;
  lateralFrom: number;
  lateralTo: number;
  elevationFrom: number;
  elevationTo: number;
}

export interface CsdCoordination {
  frame: CsdSectionFrame | null;
  boundary: CsdSectionBoundary;
  request: CsdPackingRequest | null;
  result: CsdPackingResult | null;
  /** Runs that took part in the arrangement, in input order. */
  packed: CsdRunInput[];
  skipped: CsdSkippedRun[];
  diagnostics: string[];
}

const EPS = 1e-9;
const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** Unit plan direction and length of a run. Zero-length runs get a null direction. */
export function runAxis(start: [number, number], end: [number, number]): { dir: [number, number] | null; length: number } {
  const dx = (end?.[0] ?? 0) - (start?.[0] ?? 0);
  const dz = (end?.[1] ?? 0) - (start?.[1] ?? 0);
  const length = Math.hypot(dx, dz);
  if (!(length > EPS)) return { dir: null, length: 0 };
  return { dir: [dx / length, dz / length], length };
}

/**
 * Canonical form of an axis: the same corridor drawn in either direction gets
 * the same frame, and the lateral axis points the same way every time.
 */
function canonical(dir: [number, number]): [number, number] {
  const [dx, dz] = dir;
  if (Math.abs(dx) >= Math.abs(dz)) return dx >= 0 ? [1, 0] : [-1, 0];
  return dz >= 0 ? [0, 1] : [0, -1];
}

function dot(a: [number, number], b: [number, number]): number {
  return a[0] * b[0] + a[1] * b[1];
}

/** A boundary that fits every run in one row, clearances included. */
export function suggestBoundary(
  runs: CsdRunInput[],
  clearance = 0,
  edgeClearance = 0,
): CsdSectionBoundary {
  const usable = runs.filter((r) => positive(r.width) && positive(r.height));
  if (!usable.length) return { width: 1, height: 1 };
  const width = usable.reduce((s, r) => s + r.width, 0) + clearance * Math.max(0, usable.length - 1) + 2 * edgeClearance;
  const height = Math.max(...usable.map((r) => r.height)) + 2 * edgeClearance;
  return { width: round(width), height: round(height) };
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * Build the packing problem for a set of runs and solve it.
 * Runs that are not parallel to the frame axis, or that carry no usable
 * size, are skipped with a reason.
 */
export function buildCsdCoordination(
  runs: CsdRunInput[],
  options: CsdCoordinationOptions = {},
): CsdCoordination {
  const clearance = Math.max(0, options.clearance ?? 0.05);
  const edgeClearance = Math.max(0, options.edgeClearance ?? 0.05);
  const minAxisDot = options.minAxisDot ?? 0.9;
  const skipped: CsdSkippedRun[] = [];
  const diagnostics: string[] = [];
  const empty: CsdCoordination = {
    frame: null,
    boundary: options.boundary ?? { width: 1, height: 1 },
    request: null,
    result: null,
    packed: [],
    skipped,
    diagnostics,
  };

  const sized: CsdRunInput[] = [];
  for (const run of runs ?? []) {
    if (!positive(run.width) || !positive(run.height)) {
      skipped.push({ id: run.id, label: run.label, reason: "no usable cross-section size" });
      continue;
    }
    sized.push(run);
  }
  if (!sized.length) {
    diagnostics.push("No MEP run carries a usable cross-section size — nothing to coordinate.");
    return empty;
  }

  // The longest run sets the section axis.
  let reference: { run: CsdRunInput; dir: [number, number]; length: number } | null = null;
  for (const run of sized) {
    const a = runAxis(run.start, run.end);
    if (!a.dir) {
      skipped.push({ id: run.id, label: run.label, reason: "zero-length run" });
      continue;
    }
    if (!reference || a.length > reference.length) reference = { run, dir: a.dir, length: a.length };
  }
  if (!reference) {
    diagnostics.push("No run has a plan direction — nothing to coordinate.");
    return empty;
  }

  const axis = canonical(reference.dir);
  const lateral: [number, number] = [-axis[1], axis[0]];
  const frame: CsdSectionFrame = { axis, lateral, baseLateral: 0, baseElevation: 0 };

  const packed: CsdRunInput[] = [];
  for (const run of sized) {
    const a = runAxis(run.start, run.end);
    if (!a.dir) continue; // already reported as zero-length
    if (Math.abs(dot(a.dir, axis)) < minAxisDot) {
      skipped.push({
        id: run.id,
        label: run.label,
        reason: "runs at an angle to the section axis are not packed",
      });
      continue;
    }
    packed.push(run);
  }
  if (!packed.length) {
    diagnostics.push("Every run is at an angle to the section axis — nothing to coordinate.");
    return { ...empty, frame, skipped, diagnostics };
  }

  const centers = packed.map((r) => dot(midpoint(r), lateral));
  const lefts = packed.map((r, i) => centers[i] - r.width / 2);
  frame.baseLateral = Math.min(...lefts);
  frame.baseElevation = Math.min(...packed.map((r) => r.elevation));

  const items: CsdServiceItem[] = packed.map((run, i) => ({
    id: run.id,
    system: run.system || run.type,
    width: run.width,
    height: run.height,
    clearance,
    edgeClearance,
    preferred: {
      x: round(Math.max(0, lefts[i] - frame.baseLateral)),
      y: round(Math.max(0, run.elevation - frame.baseElevation)),
    },
    rotatable: false,
  }));

  const boundary = options.boundary && positive(options.boundary.width) && positive(options.boundary.height)
    ? options.boundary
    : suggestBoundary(packed, clearance, edgeClearance);

  const request: CsdPackingRequest = {
    boundary,
    items,
    options: {
      gridSize: options.gridSize ?? 0.05,
      allowRotation: false,
      verticalPreference: options.verticalPreference ?? "none",
      maxSolutions: options.maxSolutions ?? 8,
    },
  };

  // A coordinated section must stay put. The boundary is derived from the runs,
  // so the solver always places a compliant arrangement one edge clearance above
  // and to the right of it: packing a section that was already coordinated moved
  // the whole group again on every Pack + Apply (0.05 m up and 0.05 m across per
  // round, with nothing on screen saying it was settled).
  //
  // The test is not "is the current arrangement compliant" - a loose, compliant
  // section should still be compacted. It is "would the solver only translate
  // the current arrangement": when every run's own move is the same shift, the
  // arrangement is already the answer and the move is pure drift.
  const currentPlacements: CsdPlacement[] = packed.map((run, i) => ({
    id: run.id,
    x: round(Math.max(0, lefts[i] - frame.baseLateral)),
    y: round(Math.max(0, run.elevation - frame.baseElevation)),
    width: run.width,
    height: run.height,
    system: items[i]?.system ?? run.system ?? run.type,
    rotated: false,
  }));

  const result = optimizeCsdPacking(request);
  for (const d of result.diagnostics ?? []) diagnostics.push(d);

  const best = result.candidates?.[0];
  if (best && best.placements.length && arrangementSatisfies(currentPlacements, items, request.relationships ?? [])) {
    const currentById = new Map(currentPlacements.map((p) => [p.id, p]));
    let dx: number | null = null;
    let dy: number | null = null;
    let rigid = true;
    for (const placement of best.placements) {
      const now = currentById.get(placement.id);
      if (!now) { rigid = false; break; }
      const shiftX = placement.x - now.x;
      const shiftY = placement.y - now.y;
      if (dx === null) { dx = shiftX; dy = shiftY; }
      else if (Math.abs(shiftX - dx) > 1e-6 || Math.abs(shiftY - (dy ?? 0)) > 1e-6) { rigid = false; break; }
    }
    if (rigid && (Math.abs(dx ?? 0) > 1e-9 || Math.abs(dy ?? 0) > 1e-9)) {
      const occupiedArea = currentPlacements.reduce((sum, p) => sum + p.width * p.height, 0);
      const minX = Math.min(...currentPlacements.map((p) => p.x));
      const minY = Math.min(...currentPlacements.map((p) => p.y));
      const maxX = Math.max(...currentPlacements.map((p) => p.x + p.width));
      const maxY = Math.max(...currentPlacements.map((p) => p.y + p.height));
      const envelopeArea = Math.max(0, (maxX - minX) * (maxY - minY));
      diagnostics.push(
        "Section already coordinated: the solver would only translate it, so the current positions are kept and there is nothing to move.",
      );
      const settled: CsdPackingResult = {
        status: "solved",
        candidates: [{
          id: "current-arrangement",
          placements: currentPlacements,
          compliant: true,
          metrics: {
            occupiedArea,
            envelopeArea,
            utilization: envelopeArea > 0 ? occupiedArea / envelopeArea : 1,
            preferenceDistance: 0,
            normalizedPreferenceDistance: 0,
            compactness: envelopeArea / Math.max(1e-9, boundary.width * boundary.height),
            verticalPenalty: 0,
            score: 0,
          },
        }],
        exploredNodes: result.exploredNodes,
        searchComplete: result.searchComplete,
        diagnostics: result.diagnostics ?? [],
      };
      return { frame, boundary, request, result: settled, packed, skipped, diagnostics };
    }
  }

  return { frame, boundary, request, result, packed, skipped, diagnostics };
}

function midpoint(run: CsdRunInput): [number, number] {
  return [(run.start[0] + run.end[0]) / 2, (run.start[1] + run.end[1]) / 2];
}

/**
 * The moves that put the runs where the chosen arrangement places them.
 * Returns an empty list when the candidate does not cover every packed run.
 */
export function movesForCandidate(
  coordination: CsdCoordination,
  candidateIndex = 0,
): CsdRunMove[] {
  const { frame, result, packed } = coordination;
  const candidate: CsdPackingCandidate | undefined = result?.candidates?.[candidateIndex];
  if (!frame || !candidate) return [];
  const byId = new Map(packed.map((r) => [r.id, r]));
  const moves: CsdRunMove[] = [];
  for (const placement of candidate.placements) {
    const run = byId.get(placement.id);
    if (!run) continue;
    const lateralFrom = round(dot(midpoint(run), frame.lateral));
    const lateralTo = round(frame.baseLateral + placement.x + placement.width / 2);
    const elevationFrom = round(run.elevation);
    const elevationTo = round(frame.baseElevation + placement.y);
    const shift = lateralTo - lateralFrom;
    moves.push({
      id: run.id,
      label: run.label,
      dx: round(shift * frame.lateral[0]),
      dz: round(shift * frame.lateral[1]),
      dy: round(elevationTo - elevationFrom),
      lateralFrom,
      lateralTo,
      elevationFrom,
      elevationTo,
    });
  }
  return moves;
}

/** True when no move actually changes anything (the runs are already coordinated). */
export function movesAreNoops(moves: CsdRunMove[], tolerance = 0.005): boolean {
  return moves.every((m) => Math.abs(m.dx) <= tolerance && Math.abs(m.dz) <= tolerance && Math.abs(m.dy) <= tolerance);
}
