/**
 * Stored connector semantics for plain MEP runs (Revit parity rank 5).
 *
 * Before this module, connectivity for authored duct/pipe/cable-tray/
 * conduit runs was purely geometry-derived: `connectivity.ts` re-derived
 * every pair from end positions on every recompute, and the lifecycle
 * (`model-lifecycle.ts`) held per-run "start"/"end" connectors with ZERO
 * edges between them — nothing ever called `lifecycle.connect()` for
 * authored runs, so no port-to-port edge was ever stored or persisted.
 *
 * This module closes that gap in three steps:
 *
 *   1. DERIVE — `deriveRunConnectors` turns a linear run's geometry into
 *      its two stored ports (start/end), with domain, shape, size and
 *      system classification from the element itself. This is the same
 *      derivation `authoring.ts` used to register connectors in the
 *      lifecycle, extracted here so it is pure and unit-testable.
 *      One deliberate correction: run ports are `flowDirection: "inout"`.
 *      The old inline derivation marked start "in" and end "out" by DRAW
 *      order, but draw order is not flow direction — a run drawn
 *      right-to-left joins its "start" to the next run's "start", and the
 *      compatibility gate would have rejected that legitimate join as
 *      "both connectors are inlets". A linear run is a bidirectional
 *      segment; flow direction is decided by the system, not the draw.
 *
 *   2. ADOPT — `adoptStoredConnections` scans geometry-touching pairs and
 *      stores a port-to-port edge for each one whose contact is explained
 *      by a coincident connector pair. Adoption is idempotent (already-
 *      edged pairs are skipped) and never invents an edge: a run end
 *      landing on another run's body, or two runs crossing, has no port
 *      at the contact, so no edge is stored — the contact is reported as
 *      an unadopted contact instead of silently counting as connected.
 *      Fittings and equipment get NO derived ports here: fittings are
 *      junctions whose connectivity stays positional, and equipment is a
 *      terminal. Their contacts remain geometry-derived by design (see
 *      `system-tree.ts`); deriving fitting ports from arm angles would
 *      risk disconnecting working elbow joints and is out of scope.
 *
 *   3. TRUST — `computeMepSystemTree(elements, { connections })` treats
 *      stored edges as authoritative for linear↔linear pairs: when a
 *      connection list is supplied, two runs connect ONLY through a stored
 *      edge. Geometry still joins pairs that involve a fitting or
 *      equipment (unmanaged elements). When no connection list is
 *      supplied the tree behaves exactly as before (pure geometry), so
 *      legacy callers and existing tests are unaffected.
 *
 * Persistence: edges live in `MepModelLifecycle` (`connections`), which
 * the project save already snapshots into `mepLifecycle`
 * (`projects.ts: current.mepLifecycle = lifecycle.snapshot()`) and the
 * load rehydrates. A stored edge therefore survives save/reload, and —
 * because the tree reads stored edges — connectivity survives a model
 * edit without re-derivation: moving a run does not re-derive its
 * connections; the lifecycle revalidates them on edit and drops only the
 * ones whose ports disappeared or became incompatible.
 *
 * Pure module: no DOM, no three.js, no ctx. Safe to unit-test in Node.
 */

import {
  connectedPairs,
  isMepElement,
  linearEnds,
  LINEAR_MEP,
  CONNECT_TOL,
  CONNECT_TOL_Y,
  fittingPortAngles,
  fittingReach,
  type MepLike,
} from "./connectivity";
import { fittingArmLength } from "./fitting-outline";
import { elbowGeometry } from "./elbow-geometry";
import {
  areConnectorDirectionsOpposing,
  evaluateConnectorCompatibility,
  type ConnectorConnection,
  type MepConnector,
} from "./connectors";

/** Plan tolerance (m) for two run ports to count as coincident. Mirrors the
 * linear touch tolerance in connectivity.ts (pointTouches uses 0.05 m plan
 * for a free end against a run body). */
export const PORT_TOL_PLAN = 0.05;
/** Vertical tolerance (m) for two run ports to count as coincident. */
export const PORT_TOL_Y = CONNECT_TOL_Y;
/** Plan tolerance (m) for a run end to land on a fitting's arm end. Wider than
 * the run-to-run tolerance because the fitting's centre is not exactly on the
 * corner the runs meet at; still far below a run that stops short. */
export const FITTING_PORT_TOL_PLAN = 0.12;

/** A stored edge expressed as the connector pair it joins. */
export interface StoredConnectionQuad {
  sourceElementId: string;
  sourceConnector: string;
  targetElementId: string;
  targetConnector: string;
}

export type UnadoptedReason =
  /** A compatible port pair exists at the contact — the edge is adoptable
   * but has not been stored yet (adoption has not run). */
  | "not-yet-stored"
  /** Ports coincide at the contact but fail compatibility (domain, system
   * classification or flow direction). */
  | "incompatible-ports"
  /** No port pair coincides at the contact: a run end on another run's
   * body, or two runs crossing. No junction fitting, no edge. */
  | "no-port-pair"
  /** A run meets a fitting geometrically, but its end does not land on one
   * of the fitting's arms: the run stops short of the joint, or runs past
   * it. The most common real mistake - a run a few centimetres short of an
   * elbow - reads this way instead of silently counting as connected. */
  | "port-not-coincident";

export interface UnadoptedContact {
  elementAId: string;
  elementBId: string;
  reason: UnadoptedReason;
  detail: string;
}

export interface AdoptionResult {
  /** New edges to store (one quad per newly adopted pair). */
  quads: StoredConnectionQuad[];
  /** Geometry-touching linear↔linear pairs that got no edge, with the
   * reason each one was left unadopted. */
  unadopted: UnadoptedContact[];
}

function domainFor(type: string): MepConnector["def"]["domain"] {
  if (type === "duct") return "duct";
  if (type === "pipe") return "pipe";
  if (type === "cable-tray") return "cabletray";
  return "conduit";
}

/**
 * The two stored ports of a linear MEP run, derived from its geometry —
 * the same derivation authoring.ts registers in the lifecycle on every
 * rebuild, extracted here so it is pure and testable.
 *
 * Returns null when the element is not a linear run, or when its geometry
 * is degenerate (missing/invalid endpoints, zero length): a degenerate run
 * has no ports, and callers must skip the lifecycle call entirely for it
 * (registering an empty port list would drop its existing edges).
 */
export function deriveRunConnectors(e: MepLike): MepConnector[] | null {
  if (!LINEAR_MEP.has(e.type)) return null;
  const p = e.params;
  const start = p.start, end = p.end;
  if (!start || !end ||
      !Number.isFinite(start[0]) || !Number.isFinite(start[1]) ||
      !Number.isFinite(end[0]) || !Number.isFinite(end[1])) return null;
  const dx = end[0] - start[0], dz = end[1] - start[1];
  const length = Math.hypot(dx, dz);
  if (!(length >= 1e-6)) return null;
  const domain = domainFor(e.type);
  const shape = e.type === "pipe" || e.type === "conduit" ? "round" : "rectangular";
  const size: number | [number, number] = shape === "round"
    ? Math.max(0.001, p.thickness || p.width || 0.05)
    : [Math.max(0.001, p.width || p.thickness || 0.1), Math.max(0.001, p.height || p.thickness || 0.1)];
  const classification = String(
    e.properties?.systemClassification ??
    e.properties?.systemType ??
    domain + "-default",
  );
  const y0 = p.elevation || 0, y1 = p.endElevation ?? y0;
  // Run ports are bidirectional ("inout"): draw order is not flow
  // direction, so start↔start and end↔end joins are legitimate.
  const make = (
    name: string, x: number, y: number, z: number,
    dir: [number, number, number],
  ): MepConnector => ({
    ownerElementId: e.id,
    def: {
      name,
      origin: [0, 0, 0],
      direction: dir,
      domain: domain as MepConnector["def"]["domain"],
      shape: shape as MepConnector["def"]["shape"],
      size,
      flowDirection: "inout",
      systemClassification: classification,
    },
    worldOrigin: [x, y, z],
    worldDirection: dir,
    engaged: false,
    connectedTo: null,
  });
  return [
    make("start", start[0], y0, start[1], [-dx / length, (y0 - y1) / Math.max(length, 1e-6), -dz / length]),
    make("end", end[0], y1, end[1], [dx / length, (y1 - y0) / Math.max(length, 1e-6), dz / length]),
  ];
}

/**
 * The stored ports of a junction fitting, derived from the same geometry the
 * app draws and trims it with.
 *
 * Before this, a fitting had no ports at all: `deriveRunConnectors` returns
 * null for anything that is not a linear run, and adoption skipped every pair
 * that was not run-to-run, so a system drawn with elbows had no stored edge
 * anywhere and the diagnostics truthfully reported every run as disconnected.
 * The app already trims a joined run back by `fittingArmLength`, so the arm end
 * and the run end are the same point in a real joint - which is why the port
 * sits there and not at some invented offset. tests/mep-fitting-connectors
 * pins that relation so a change to the trim fails a test instead of silently
 * taking the network apart.
 *
 * Arm angles come from `fittingPortAngles` (elbow: the two run-facing
 * directions; tee: two mains and the branch; cap: one; transition/union: the
 * two in line), so a fitting is a node with one port per arm, exactly as a run
 * is a node with two.
 */
export function deriveFittingConnectors(e: MepLike, neighbours: MepLike[] = []): MepConnector[] | null {
  if (!e || e.type !== "fitting") return null;
  const p = e.params;
  const pt = p?.point;
  if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) return null;
  const isRound = p.parentType === "pipe" || p.parentType === "conduit";
  const w = Math.max(0.001, Number(p.thickness) || 0.1);
  const h = Math.max(0.001, Number(p.height) || w);
  const arm = fittingArmLength(w, h, Number(p.bendRadius), isRound);
  if (!(arm > 0)) return null;
  const domain = domainFor(String(p.parentType ?? "duct"));
  const shape = isRound ? "round" : "rectangular";
  const size: number | [number, number] = isRound ? w : [w, h];
  const classification = String(
    e.properties?.systemClassification ??
    e.properties?.systemType ??
    domain + "-default",
  );
  const y = Number(p.elevation) || 0;
  // Arm directions. An explicit angleIn/angleOut is authoritative. Without
  // one - which is the case for every elbow the app inserts itself; it stores
  // the corner point and nothing else - the arms point at the runs that
  // actually meet the fitting, so the ports sit where the joint is instead of
  // along a default axis that has nothing to do with the drawn plan.
  // Arm directions and how far out the ports sit. Three cases, in order of
  // authority:
  //  1. A bent fitting with its own angles and radius: the app's own elbow
  //     geometry gives the two tangent points T1/T2, which is exactly where it
  //     trims the adjoining runs. Measured on the served build: an elbow at
  //     (9.46, -37.57) with angleIn -45 deg, angleOut 59.8 deg and r 0.9 puts
  //     T1 at (8.6336, -36.7436) and T2 at (10.0485, -36.5602), against the
  //     drawn run ends (8.6338, -36.7438) and (10.0480, -36.5603).
  //  2. A fitting with no angles (a plain junction placed by hand): the runs
  //     that reach it give the directions, at the distance they meet it.
  //  3. Neither: the stored angles at the drawing arm, so a free fitting still
  //     reports ports where its arms are drawn.
  const bend = Number(p.bendRadius);
  let angles: number[];
  let portDistances: number[];
  // Only a bend has two tangent points. A tee, cross, wye or cap keeps its own
  // arm set from fittingPortAngles - its branch is not a tangent of a bend.
  const isBend = (p.fittingKind ?? "elbow") === "elbow";
  const elbow = isBend && Number.isFinite(p.angleIn) && Number.isFinite(p.angleOut) && Number.isFinite(bend) && bend > 0
    ? elbowGeometry(pt as [number, number], Number(p.angleIn), Number(p.angleOut), bend)
    : null;
  if (elbow) {
    angles = [Number(p.angleIn) + Math.PI, Number(p.angleOut)];
    portDistances = [elbow.tangent, elbow.tangent];
  } else {
    const reach = fittingReach(p);
    const dirs: number[] = [];
    const dists: number[] = [];
    for (const n of neighbours) {
      if (!n || !LINEAR_MEP.has(n.type)) continue;
      const ends = linearEnds(n);
      if (!ends) continue;
      // A run can end exactly ON the fitting: that is what a tee looks like
      // once the host run is split at the branch point. Distance zero is a
      // joint, not a degenerate case, so the arm direction comes from the run's
      // own axis and the port sits a hair out from the centre.
      const s0 = n.params?.start, e0 = n.params?.end;
      const axisOf = s0 && e0 && Math.hypot(e0[0] - s0[0], e0[1] - s0[1]) > 1e-9
        ? { x: (e0[0] - s0[0]) / Math.hypot(e0[0] - s0[0], e0[1] - s0[1]), z: (e0[1] - s0[1]) / Math.hypot(e0[0] - s0[0], e0[1] - s0[1]) }
        : null;
      for (let ei = 0; ei < ends.length; ei++) {
        const end = ends[ei];
        const dx = end.x - pt[0], dz = end.z - pt[1];
        const d = Math.hypot(dx, dz);
        if (d > reach + CONNECT_TOL) continue;
        let ang: number;
        if (d > 1e-6) {
          ang = Math.atan2(dz, dx);
        } else if (axisOf) {
          // ei 0 = the run's start: the run leaves the fitting along +axis.
          // ei 1 = the run's end: it arrives along +axis, so the arm points back.
          ang = Math.atan2(ei === 0 ? axisOf.z : -axisOf.z, ei === 0 ? axisOf.x : -axisOf.x);
        } else {
          continue;
        }
        if (dirs.some((a) => Math.abs(Math.atan2(Math.sin(a - ang), Math.cos(a - ang))) < 0.05)) continue;
        dirs.push(ang);
        dists.push(Math.max(d, 0.02));
      }
    }
    if (dirs.length) {
      const order = dirs.map((_, i) => i).sort((i, j) => dirs[i] - dirs[j]);
      angles = order.map((i) => dirs[i]);
      portDistances = order.map((i) => dists[i]);
    } else {
      angles = fittingPortAngles(p);
      portDistances = angles.map(() => arm);
    }
  }
  if (!angles.length) return null;
  return angles.map((ang, i) => {
    const dir: [number, number, number] = [Math.cos(ang), 0, Math.sin(ang)];
    return {
      ownerElementId: e.id,
      def: {
        name: "arm" + i,
        origin: [0, 0, 0],
        direction: dir,
        domain: domain as MepConnector["def"]["domain"],
        shape: shape as MepConnector["def"]["shape"],
        size,
        flowDirection: "inout",
        systemClassification: classification,
      },
      worldOrigin: [pt[0] + dir[0] * (portDistances[i] ?? arm), y, pt[1] + dir[2] * (portDistances[i] ?? arm)],
      worldDirection: dir,
      engaged: false,
      connectedTo: null,
    };
  });
}

/** Unordered element-pair key, for "already edged" checks. */
function pairKey(a: string, b: string): string {
  return a < b ? a + "|" + b : b + "|" + a;
}

function portDistance3(a: MepConnector, b: MepConnector): { plan: number; vertical: number } {
  const plan = Math.hypot(
    a.worldOrigin[0] - b.worldOrigin[0],
    a.worldOrigin[2] - b.worldOrigin[2],
  );
  return { plan, vertical: Math.abs(a.worldOrigin[1] - b.worldOrigin[1]) };
}

interface PortPairScan {
  /** Best coincident port pair, if any (closest, ties by connector name). */
  best: { a: MepConnector; b: MepConnector; plan: number } | null;
  /** Compatibility of the best pair, when one exists. */
  compatibility: ReturnType<typeof evaluateConnectorCompatibility> | null;
}

function scanPortPairs(
  aPorts: MepConnector[],
  bPorts: MepConnector[],
  tolPlan: number = PORT_TOL_PLAN,
): PortPairScan {
  // P0-05: direction opposition is checked per candidate pair, not just
  // on the closest pair. Two ports can coincide geometrically while
  // pointing the same way (e.g. two runs drawn in the same direction
  // whose ends meet) — that pair must never be adopted as a connection.
  // When several port pairs coincide, a direction-opposing compatible
  // pair is preferred over a closer same-direction pair; only when no
  // compatible pair exists is the closest pair returned, so the caller
  // can still report it as "incompatible-ports" with the
  // direction-opposition reason instead of silently adopting it or
  // misreporting it as "no-port-pair".
  let best: PortPairScan["best"] = null;
  let bestCompatible: PortPairScan["best"] = null;
  let bestCompatibility: PortPairScan["compatibility"] = null;
  let bestCompatibleCompatibility: PortPairScan["compatibility"] = null;
  for (const a of aPorts) {
    for (const b of bPorts) {
      const d = portDistance3(a, b);
      if (d.plan > tolPlan || d.vertical > PORT_TOL_Y) continue;
      // Explicit direction check (same check evaluateConnectorCompatibility
      // applies): opposing directions are required for a face-to-face mate.
      const directionsOppose = areConnectorDirectionsOpposing(a, b);
      const compatibility = evaluateConnectorCompatibility(a, b);
      const candidate = { a, b, plan: d.plan };
      const closer = (current: PortPairScan["best"]) =>
        !current || candidate.plan < current.plan - 1e-9 ||
        (Math.abs(candidate.plan - current.plan) <= 1e-9 &&
          (a.def.name + "|" + b.def.name) < (current.a.def.name + "|" + current.b.def.name));
      if (closer(best)) { best = candidate; bestCompatibility = compatibility; }
      // A pair is adoptable only when it is compatible AND its directions
      // oppose; compatibility already includes the opposition check, but
      // the explicit flag keeps a same-direction pair from ever being
      // preferred over an opposing one at the same contact.
      if (directionsOppose && compatibility.compatible && closer(bestCompatible)) {
        bestCompatible = candidate;
        bestCompatibleCompatibility = compatibility;
      }
    }
  }
  const chosen = bestCompatible ?? best;
  return {
    best: chosen,
    compatibility: bestCompatible ? bestCompatibleCompatibility : bestCompatibility,
  };
}

type PairClass =
  | { kind: "adoptable"; quad: StoredConnectionQuad }
  | { kind: "incompatible-ports"; detail: string }
  | { kind: "no-port-pair"; detail: string }
  | { kind: "port-not-coincident"; detail: string };

/**
 * Classify every geometry-touching linear↔linear pair that has no stored
 * edge yet. Pairs already covered by a stored edge are skipped (adoption
 * is idempotent). Pairs involving a fitting or equipment are not
 * candidates — their connectivity stays geometry-derived by design.
 */
function classifyPairs(
  elements: MepLike[],
  existing: ConnectorConnection[],
): Array<{ a: MepLike; b: MepLike; result: PairClass }> {
  const mep = elements.filter(isMepElement);
  const portsById = new Map<string, MepConnector[]>();
  for (const e of mep) {
    const ports = deriveRunConnectors(e) ?? deriveFittingConnectors(e, mep);
    if (ports) portsById.set(e.id, ports);
  }
  const edged = new Set<string>();
  for (const c of existing) {
    if (typeof c?.sourceElementId === "string" && typeof c?.targetElementId === "string") {
      edged.add(pairKey(c.sourceElementId, c.targetElementId));
    }
  }
  const out: Array<{ a: MepLike; b: MepLike; result: PairClass }> = [];
  // Candidate pairs: the geometry-touching pairs, plus every run end that
  // reaches a fitting. The second set is needed because a fitting the app
  // inserted itself stores only its corner point, so `pointTouches` cannot
  // know which way its arms point - adoption works it out from the runs that
  // meet it, and the pinned law that a run 0.32 m from a fitting centre does
  // NOT count as connected stays exactly as it was.
  const pairs = connectedPairs(mep).slice();
  const seenPairs = new Set(pairs.map(([a, b]) => pairKey(a.id, b.id)));
  // Run ends bucketed on a plan grid, so a fitting only looks at the run ends
  // in its own neighbourhood. The first version of this compared every fitting
  // against every run on every rebuild - O(fittings x runs), which on a
  // 96,936-entity drawing is millions of distance checks per rebuild and showed
  // up as a load regression. Same idea as the grid in connectivity.ts.
  const CELL_M = 2;
  const cellOf = (v: number) => Math.floor(v / CELL_M);
  const endsByCell = new Map<string, Array<{ run: MepLike; x: number; z: number }>>();
  for (const r of mep) {
    if (!LINEAR_MEP.has(r.type)) continue;
    const ends = linearEnds(r);
    if (!ends) continue;
    for (const end of ends) {
      const key = cellOf(end.x) + "," + cellOf(end.z);
      const bucket = endsByCell.get(key);
      const item = { run: r, x: end.x, z: end.z };
      if (bucket) bucket.push(item);
      else endsByCell.set(key, [item]);
    }
  }
  const fittings = mep.filter((e) => e.type === "fitting" && e.params?.point);
  for (const f of fittings) {
    const reach = fittingReach(f.params) + CONNECT_TOL;
    const [cx, cz] = f.params.point!;
    const span = Math.max(1, Math.ceil(reach / CELL_M));
    const x0 = cellOf(cx), z0 = cellOf(cz);
    for (let ix = x0 - span; ix <= x0 + span; ix++) {
      for (let iz = z0 - span; iz <= z0 + span; iz++) {
        const bucket = endsByCell.get(ix + "," + iz);
        if (!bucket) continue;
        for (const { run, x, z } of bucket) {
          if (Math.hypot(x - cx, z - cz) > reach) continue;
          const k = pairKey(f.id, run.id);
          if (seenPairs.has(k)) continue;
          seenPairs.add(k);
          pairs.push([run, f]);
        }
      }
    }
  }
  for (const [a, b] of pairs) {
    const aLinear = LINEAR_MEP.has(a.type);
    const bLinear = LINEAR_MEP.has(b.type);
    if (aLinear !== bLinear && (a.type === "fitting" || b.type === "fitting")) {
      // A run meeting a fitting: the run is a node with two ports, the
      // fitting a node with one port per arm. An edge is stored only when a
      // run end lands on an arm end and the ports are compatible; a run that
      // stops short of the arm is reported, never joined.
      if (edged.has(pairKey(a.id, b.id))) continue;
      const runEl = aLinear ? a : b;
      const fitEl = aLinear ? b : a;
      // A fitting's arm end and the run end it trims against are the same
      // joint, but the fitting's centre sits slightly off the corner the runs
      // meet at, so the residual between port and run end is larger than two
      // run ports mating face to face. Measured on a 600x400 elbow: 0.047 m.
      // FITTING_PORT_TOL keeps that inside the joint while staying far below
      // the 0.5 m a run genuinely short of the fitting is out by.
      const scan = scanPortPairs(portsById.get(runEl.id) ?? [], portsById.get(fitEl.id) ?? [], FITTING_PORT_TOL_PLAN);
      if (!scan.best) {
        out.push({
          a, b,
          result: {
            kind: "port-not-coincident",
            detail: `Run '${runEl.id}' meets fitting '${fitEl.id}' geometrically, but its end does not land on one of the fitting's arms — the run stops short of the joint or runs past it. No stored edge was created.`,
          },
        });
        continue;
      }
      if (!scan.compatibility?.compatible) {
        out.push({
          a, b,
          result: {
            kind: "incompatible-ports",
            detail: `Run '${runEl.id}':${scan.best.a.def.name} and fitting '${fitEl.id}':${scan.best.b.def.name} coincide but are incompatible: ${(scan.compatibility?.reasons ?? []).join("; ")} — no stored edge was created.`,
          },
        });
        continue;
      }
      out.push({
        a, b,
        result: {
          kind: "adoptable",
          quad: {
            sourceElementId: runEl.id,
            sourceConnector: scan.best.a.def.name,
            targetElementId: fitEl.id,
            targetConnector: scan.best.b.def.name,
          },
        },
      });
      continue;
    }
    if (!aLinear || !bLinear) continue;
    if (edged.has(pairKey(a.id, b.id))) continue;
    // Two runs whose ends meet where a junction fitting sits are joined
    // THROUGH that fitting, not directly across it: a tee splits its host run,
    // and a direct host-to-host edge would bypass the branch point.
    if (fittings.some((f) => {
      const [fx, fz] = f.params.point!;
      return linearEnds(a)?.some((e) => Math.hypot(e.x - fx, e.z - fz) <= FITTING_PORT_TOL_PLAN)
        && linearEnds(b)?.some((e) => Math.hypot(e.x - fx, e.z - fz) <= FITTING_PORT_TOL_PLAN);
    })) continue;
    const aPorts = portsById.get(a.id) ?? [];
    const bPorts = portsById.get(b.id) ?? [];
    const scan = scanPortPairs(aPorts, bPorts);
    if (!scan.best) {
      out.push({
        a, b,
        result: {
          kind: "no-port-pair",
          detail: `Run '${a.id}' touches run '${b.id}' geometrically but no port pair coincides at the contact (end on body, or crossing runs) — add a junction fitting (tee/cross) to connect them; no stored edge was created.`,
        },
      });
      continue;
    }
    if (!scan.compatibility?.compatible) {
      out.push({
        a, b,
        result: {
          kind: "incompatible-ports",
          detail: `Ports '${a.id}:${scan.best.a.def.name}' and '${b.id}:${scan.best.b.def.name}' coincide but are incompatible: ${(scan.compatibility?.reasons ?? []).join("; ")} — no stored edge was created.`,
        },
      });
      continue;
    }
    out.push({
      a, b,
      result: {
        kind: "adoptable",
        quad: {
          sourceElementId: a.id,
          sourceConnector: scan.best.a.def.name,
          targetElementId: b.id,
          targetConnector: scan.best.b.def.name,
        },
      },
    });
  }
  return out;
}

/**
 * Adopt stored edges for geometry-touching runs: the quad list from the
 * pair classification (the unadopted contacts are the diagnostics for the
 * pairs that got no edge). Callers store the quads — see
 * `syncStoredConnections` for the lifecycle-backed version.
 */
export function adoptStoredConnections(
  elements: MepLike[],
  existing: ConnectorConnection[],
): AdoptionResult {
  const quads: StoredConnectionQuad[] = [];
  const unadopted: UnadoptedContact[] = [];
  for (const { a, b, result } of classifyPairs(elements, existing)) {
    if (result.kind === "adoptable") quads.push(result.quad);
    else unadopted.push({ elementAId: a.id, elementBId: b.id, reason: result.kind, detail: result.detail });
  }
  return { quads, unadopted };
}

/**
 * The unadopted contacts for a model that already has stored edges:
 * every geometry-touching linear↔linear pair with no stored edge between
 * its two elements, classified by whether a compatible port pair exists
 * at the contact. Used by the system tree so the browser can report
 * contacts that are geometrically touching but NOT connected.
 */
export function findUnadoptedContacts(
  elements: MepLike[],
  existing: ConnectorConnection[],
): UnadoptedContact[] {
  const out: UnadoptedContact[] = [];
  for (const { a, b, result } of classifyPairs(elements, existing)) {
    if (result.kind === "adoptable") {
      out.push({
        elementAId: a.id,
        elementBId: b.id,
        reason: "not-yet-stored",
        detail: `Ports '${a.id}:${result.quad.sourceConnector}' and '${b.id}:${result.quad.targetConnector}' coincide and are compatible, but no stored edge exists yet — run adoption to store it.`,
      });
    } else {
      out.push({ elementAId: a.id, elementBId: b.id, reason: result.kind, detail: result.detail });
    }
  }
  return out;
}

// ── Lifecycle-backed sync ─────────────────────────────────────────────────

/** Minimal store interface: the real `MepModelLifecycle` satisfies it. */
export interface StoredConnectionStore {
  listConnections(): ConnectorConnection[];
  connect(
    sourceElementId: string,
    sourceConnector: string,
    targetElementId: string,
    targetConnector: string,
  ): ConnectorConnection;
}

export interface StoredSyncResult {
  /** Quads that were stored as edges by this call. */
  adopted: StoredConnectionQuad[];
  /** Geometry-touching pairs that got no edge, with reasons. */
  unadopted: UnadoptedContact[];
  /** Quads whose store rejected the edge (e.g. a port already engaged by
   * a different edge). The pre-existing edge is left untouched; the
   * failure is reported, never thrown — this runs on rebuild/render. */
  failed: Array<{ quad: StoredConnectionQuad; error: string }>;
}

/**
 * Adopt-and-store in one idempotent step: find adoptable pairs, store each
 * through the lifecycle, and report what was stored, what was left
 * unadopted, and what the store rejected. Safe to call on every rebuild
 * and before every system-tree render — already-edged pairs are skipped,
 * and a rejected edge never aborts the sync.
 */
export function syncStoredConnections(
  elements: MepLike[],
  store: StoredConnectionStore,
): StoredSyncResult {
  const existing = store.listConnections();
  const { quads, unadopted } = adoptStoredConnections(elements, existing);
  const adopted: StoredConnectionQuad[] = [];
  const failed: StoredSyncResult["failed"] = [];
  for (const quad of quads) {
    try {
      store.connect(quad.sourceElementId, quad.sourceConnector, quad.targetElementId, quad.targetConnector);
      adopted.push(quad);
    } catch (e) {
      failed.push({ quad, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { adopted, unadopted, failed };
}
