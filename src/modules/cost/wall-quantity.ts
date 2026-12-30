/**
 * One wall's takeoff quantities, in the wall's own geometry.
 *
 * A curved wall is an arc, not its chord: an 8 m chord with a 1.2 m sagitta is a
 * 7.2667 m radius and a 1.1658 rad sweep, so the wall is 8.472 m long, 50.830 m2 of
 * face and 6.481 m3 of concrete. The takeoff booked the chord instead - 8.000,
 * 48.000 and 6.120, the numbers for a straight wall - which is 5.9% low on both, and
 * the openings were then deducted from that chord gross, so the error rode into every
 * total the schedule printed.
 *
 * Openings are deducted by their union from the same (along-wall, height) grid the
 * cut uses, so the schedule and the mesh cannot disagree about how much was removed.
 */

import { openingUnionArea, type HostedOpeningRect } from "../wall-openings/straight-wall-pieces";
import { endEmbedment } from "../geometry/linear-join";

const EPS = 1e-6;

export interface WallQuantityInput {
  /** Chord length, metres: the distance between the wall's two points. */
  length: number;
  height: number;
  thickness: number;
  elevation?: number;
  /** Signed sagitta of the arc, metres. Absent or ~0 for a straight wall. */
  arcHeight?: number;
  openings?: HostedOpeningRect[];
}

export interface WallQuantity {
  /** True when the wall was measured along its arc rather than its chord. */
  curved: boolean;
  /** Length the takeoff books: the arc length for a curved wall. */
  length: number;
  /** One face, gross of openings, m2. */
  grossFaceArea: number;
  /** Both faces, net of the openings' union, m2. */
  faceArea: number;
  /** Net of the openings' union, m3. */
  volume: number;
  /** Area one face loses to the openings, m2 (their union). */
  removedArea: number;
}

/** Arc metrics for a wall stored as a chord plus a sagitta, or null when it is straight. */
export function wallArc(
  chord: number,
  arcHeight: number | undefined,
): { radius: number; sweep: number; arcLen: number } | null {
  const h = Math.abs(Number(arcHeight ?? 0));
  if (!(h > 0.05) || !(chord > 0.5) || !Number.isFinite(h)) return null;
  const radius = (h * h + (chord / 2) * (chord / 2)) / (2 * h);
  if (!(radius > EPS)) return null;
  const sweep = 2 * Math.asin(Math.min(1, (chord / 2) / radius));
  return { radius, sweep, arcLen: radius * sweep };
}

export function wallQuantity(input: WallQuantityInput): WallQuantity {
  const chord = Number(input.length);
  const H = Number(input.height);
  const T = Number(input.thickness);
  const arc = wallArc(chord, input.arcHeight);
  const length = arc ? arc.arcLen : chord;
  const grossFaceArea = Math.max(0, length * H);
  const removedArea = openingUnionArea(
    { length, height: H, elevation: Number(input.elevation ?? 0) },
    input.openings ?? [],
  );
  const netFace = Math.max(0, grossFaceArea - removedArea);
  return {
    curved: !!arc,
    length,
    grossFaceArea,
    faceArea: netFace * 2,
    volume: netFace * T,
    removedArea,
  };
}

/**
 * One wall's booked run, measured once for every reader.
 *
 * The schedule generator and the default quantity takeoff each used to build
 * this by hand - map the peers, call endEmbedment, walk the hosted openings -
 * so the same wall could be measured two ways and #1114 had to be fixed twice
 * before the served takeoff moved. Both now call this.
 */
export interface WallRunPeer {
  a: [number, number];
  b: [number, number];
  thickness: number;
}

export interface WallRunOpening {
  type?: string;
  hostId?: string;
  params: {
    offsetAlongHost?: number;
    width?: number;
    height?: number;
    sillHeight?: number;
  };
}

export interface WallRunInput {
  start: [number, number];
  end: [number, number];
  thickness: number;
  height: number;
  elevation?: number;
  arcHeight?: number;
  /** Every other wall in the model; the wall itself may be included. */
  peers: WallRunPeer[];
  /** Every element that could be hosted on this wall; the wrong host is ignored. */
  hosted?: WallRunOpening[];
  /** This wall's own id, so its hosted openings can be picked out. */
  id?: string;
}

export interface WallRun {
  /** Booked length: the trimmed run, measured along the arc when the wall is curved. */
  length: number;
  /** The same wall's quantities, from the one wallQuantity rule. */
  quantity: WallQuantity;
}

/** The face rectangles a wall's hosted doors and windows punch out of it. */
export function hostedOpeningRects(
  hostId: string | undefined,
  hosted: WallRunOpening[] | undefined,
  length: number,
): HostedOpeningRect[] {
  const out: HostedOpeningRect[] = [];
  for (const op of hosted ?? []) {
    if (!hostId || op.hostId !== hostId) continue;
    if (op.type !== "door" && op.type !== "window") continue;
    const sill = Number(op.params.sillHeight ?? (op.type === "window" ? 0.9 : 0)) || 0;
    const oh = Number(op.params.height ?? (op.type === "door" ? 2.1 : 1.2));
    const ow = Number(op.params.width ?? (op.type === "door" ? 0.9 : 1.2));
    if (!(ow > 0) || !(oh > 0)) continue;
    out.push({
      offset: Number(op.params.offsetAlongHost ?? length / 2) || length / 2,
      width: ow,
      sill,
      height: oh,
    });
  }
  return out;
}

/**
 * The length a wall is booked at: its centreline run, less the embedment at any
 * end that reaches into another wall's body. A branch snapped to a host runs to
 * that host's centreline, so counting the full run books the embedment twice.
 */
export function bookedWallLength(
  start: [number, number],
  end: [number, number],
  thickness: number,
  peers: WallRunPeer[],
): number {
  const raw = Math.hypot(end[0] - start[0], end[1] - start[1]);
  if (!(raw > 0)) return 0;
  const emb = endEmbedment(start, end, thickness, peers);
  return Math.max(0, raw - emb.start - emb.end);
}

/** The minimum a caller has to know about an element to book a wall run. */
export interface WallRunElement {
  id: string;
  type?: string;
  params: {
    start?: readonly number[] | null;
    end?: readonly number[] | null;
    thickness?: number;
    height?: number;
    elevation?: number;
    arcHeight?: number;
  };
}

/**
 * A wall element's run input, assembled once for every reader.
 *
 * The schedule generator and the default quantity takeoff each used to build
 * this by hand - the same peer filter, the same start/end/thickness/height
 * reads, the same hosted list - so a change to how a run is described had to be
 * made in both places. The embedment trim (#1114) had to be added twice for
 * exactly that reason. Now there is one assembly, and the two readers cannot
 * drift apart without touching this function.
 */
export function wallRunInputFromElement(
  el: WallRunElement,
  elements: readonly WallRunElement[],
  options: { ignorePeers?: boolean; defaultHeight?: number } = {},
): WallRunInput | null {
  const start = el.params?.start;
  const end = el.params?.end;
  if (!start || !end || start.length < 2 || end.length < 2) return null;
  const peers: WallRunPeer[] = options.ignorePeers ? [] : elements
    .filter((w) => w.id !== el.id && (w.type === undefined || w.type === "wall") && w.params?.start && w.params?.end)
    .map((w) => ({
      a: [Number(w.params.start![0]), Number(w.params.start![1])] as [number, number],
      b: [Number(w.params.end![0]), Number(w.params.end![1])] as [number, number],
      thickness: Number(w.params.thickness ?? 0.2),
    }));
  return {
    start: [Number(start[0]), Number(start[1])],
    end: [Number(end[0]), Number(end[1])],
    thickness: Number(el.params.thickness ?? 0.2),
    // The two readers used to disagree here: the cost takeoff defaulted a wall
    // with no height to 3 m, the schedule to 0. The default is now explicit so
    // neither reader inherits the other's answer silently.
    height: Number(el.params.height ?? options.defaultHeight ?? 0),
    elevation: Number(el.params.elevation ?? 0),
    arcHeight: Number(el.params.arcHeight ?? 0),
    peers,
    hosted: elements as unknown as WallRunOpening[],
    id: el.id,
  };
}

/** A wall element's booked run, assembled by the one shared assembly above. */
export function wallRunFromElement(
  el: WallRunElement,
  elements: readonly WallRunElement[],
  options: { ignorePeers?: boolean; defaultHeight?: number } = {},
): WallRun | null {
  const input = wallRunInputFromElement(el, elements, options);
  return input ? measureWallRun(input) : null;
}

/** A wall's booked length and quantities, from one measurement both readers share. */
export function measureWallRun(input: WallRunInput): WallRun {
  const length = bookedWallLength(input.start, input.end, input.thickness, input.peers);
  const quantity = wallQuantity({
    length,
    height: input.height,
    thickness: input.thickness,
    elevation: Number(input.elevation ?? 0),
    arcHeight: Number(input.arcHeight ?? 0),
    openings: hostedOpeningRects(input.id, input.hosted, length),
  });
  return { length: quantity.length, quantity };
}
