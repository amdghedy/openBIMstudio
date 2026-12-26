/**
 * MEP run chains: which runs and elbows are joined end to end, in order.
 *
 * A joined run is not two solids meeting at a plane. Once the joint healer has trimmed each run to
 * its elbow's tangent points, the run's end section and the elbow's end section are the same section
 * on the same plane, and drawing them as two closed solids puts two caps on that plane. Edge-on, the
 * pair reads as a dark line across the connection; that is the seam every cap-hiding attempt failed
 * to remove.
 *
 * So the drawing builds one continuous body per chain instead. This module answers only the
 * topology question: given the elbows and runs in the model, what are the chains, in order, and
 * which of them is a closed loop. It is pure (no three.js, no scene), so the ordering rules are
 * unit-tested against real elbow geometry rather than inferred from a screenshot.
 *
 * What deliberately does NOT join, and why:
 *  - A tee, cross or wye: the junction body is a different solid, and its 1.15x body already
 *    swallows the run ends, so there is no cap pair on a plane there to begin with.
 *  - A section change (reducer, transition): the swept section would have to change mid-body.
 *  - A slope: the ring frame and the run's own perpendicular section disagree, so a sloped chain
 *    stays separate until that is worked out. A sloped run is left unjoined, not guessed at.
 */
import { defaultBendRadius, elbowGeometry, type ElbowGeom, type P } from "./elbow-geometry";

/** A run as the chain builder needs it: its centreline and the section it sweeps. */
export interface ChainRun {
  id: string;
  /** duct | pipe | cable-tray | conduit */
  type: string;
  start: P;
  end: P;
  elevation?: number;
  endElevation?: number;
  /** Rectangular: the duct's width (params.thickness). Round: the diameter. */
  width: number;
  /** Rectangular: the duct's height. Round: the diameter again. */
  height: number;
}

/** An elbow as the chain builder needs it. The bend radius is the one the healer wrote back. */
export interface ChainElbow {
  id: string;
  parentType: string;
  point: P;
  angleIn: number;
  angleOut: number;
  width: number;
  height: number;
  bendRadius?: number;
  elevation?: number;
}

export type ChainMember =
  | {
      kind: "run";
      id: string;
      type: string;
      /** Traversal order along the chain: `from` is nearer the chain's start. */
      from: P;
      to: P;
      elevation: number;
      endElevation: number;
      width: number;
      height: number;
    }
  | {
      kind: "fitting";
      id: string;
      type: string;
      geom: ElbowGeom;
      elevation: number;
      width: number;
      height: number;
    };

export interface Chain {
  type: string;
  width: number;
  height: number;
  members: ChainMember[];
  /** A closed loop: the last member joins the first, so the body has no free end and no cap. */
  closed: boolean;
}

/** A run end is on its elbow's tangent point after the healer's trim; this is the slack allowed. */
const JOIN_TOL = 0.005;
/** Two members share a body only when their sections are the same section. */
const SECTION_TOL = 1e-3;
/** Bottoms at the same level: a level chain only. See the slope note at the top. */
const LEVEL_TOL = 1e-3;
/** End faces must point along the elbow's own tangent, not merely be near the point. */
const DIRECTION_TOL = 0.999;

type EndKey = string;
const runEnd = (id: string, which: "start" | "end"): EndKey => `${id}:${which}`;

interface ElbowInfo {
  elbow: ChainElbow;
  geom: ElbowGeom;
  /** Direction the elbow's face points outward at each end. */
  outDir: { start: P; end: P };
  elevation: number;
}

function unit(v: P): P {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}

function levelRun(run: ChainRun): boolean {
  const e0 = run.elevation ?? 0;
  const e1 = run.endElevation ?? e0;
  return Math.abs(e1 - e0) <= LEVEL_TOL;
}

function elbowInfo(f: ChainElbow): ElbowInfo | null {
  const width = Math.max(f.width, f.height, 0.05);
  const stored = Number(f.bendRadius);
  const r = Number.isFinite(stored) && stored > 0 ? stored : defaultBendRadius(width);
  const geom = elbowGeometry(f.point, f.angleIn, f.angleOut, r);
  if (!geom) return null;
  return {
    elbow: f,
    geom,
    // The elbow's face at T1 points back along the incoming leg; at T2 it points on along the outgoing one.
    outDir: {
      start: unit([-Math.cos(f.angleIn), -Math.sin(f.angleIn)]),
      end: unit([Math.cos(f.angleOut), Math.sin(f.angleOut)]),
    },
    elevation: f.elevation ?? 0,
  };
}

/** Direction a run's end face points, outward from the run. */
function runOutDir(run: ChainRun, which: "start" | "end"): P {
  const d = unit([run.end[0] - run.start[0], run.end[1] - run.start[1]]);
  return which === "end" ? d : [-d[0], -d[1]];
}

/**
 * The join graph: each run end that sits on an elbow's tangent point, with the end face pointing
 * the way the elbow's own face does. One-to-one; an ambiguous claim (two runs on one elbow end)
 * keeps the nearer run and drops the other rather than picking by id.
 */
function joinGraph(elbows: ElbowInfo[], runs: ChainRun[]): Map<EndKey, { elbowId: string; which: "start" | "end" }> {
  const best = new Map<EndKey, { elbowId: string; which: "start" | "end"; d: number }>();
  for (const info of elbows) {
    for (const run of runs) {
      if (run.type !== info.elbow.parentType) continue;
      if (Math.abs(run.width - info.elbow.width) > SECTION_TOL) continue;
      if (Math.abs(run.height - info.elbow.height) > SECTION_TOL) continue;
      if (!levelRun(run)) continue;
      if (Math.abs((run.elevation ?? 0) - info.elevation) > LEVEL_TOL) continue;
      for (const which of ["start", "end"] as const) {
        const q = which === "start" ? run.start : run.end;
        const dir = runOutDir(run, which);
        for (const side of ["start", "end"] as const) {
          const t = side === "start" ? info.geom.T1 : info.geom.T2;
          const d = Math.hypot(q[0] - t[0], q[1] - t[1]);
          if (d > JOIN_TOL) continue;
          // Two solids that abut face each other: the run's outward normal and the elbow's point
          // opposite ways across the joint plane. Same way round would be a run doubling back.
          if (dir[0] * info.outDir[side][0] + dir[1] * info.outDir[side][1] > -DIRECTION_TOL) continue;
          const key = runEnd(run.id, which);
          const cur = best.get(key);
          if (!cur || d < cur.d) best.set(key, { elbowId: info.elbow.id, which: side, d });
        }
      }
    }
  }
  // One run per elbow end: keep the closest claim, drop the rest.
  const out = new Map<EndKey, { elbowId: string; which: "start" | "end" }>();
  const taken = new Set<string>();
  for (const [key, v] of [...best.entries()].sort((a, b) => a[1].d - b[1].d)) {
    const slot = `${v.elbowId}:${v.which}`;
    if (taken.has(slot)) continue;
    taken.add(slot);
    out.set(key, { elbowId: v.elbowId, which: v.which });
  }
  return out;
}

function runMember(run: ChainRun, forward: boolean): ChainMember {
  const elevation = run.elevation ?? 0;
  const endElevation = run.endElevation ?? elevation;
  return {
    kind: "run",
    id: run.id,
    type: run.type,
    from: forward ? run.start : run.end,
    to: forward ? run.end : run.start,
    elevation: forward ? elevation : endElevation,
    endElevation: forward ? endElevation : elevation,
    width: run.width,
    height: run.height,
  };
}

/**
 * Chains of runs and elbows, each in traversal order. Chains of one member are not returned: there
 * is nothing to join, and the element keeps its own solid.
 */
export function planRunChains(elbows: ChainElbow[], runs: ChainRun[]): Chain[] {
  const infos: ElbowInfo[] = [];
  for (const f of elbows) {
    const info = elbowInfo(f);
    if (info) infos.push(info);
  }
  const byElbowId = new Map(infos.map((i) => [i.elbow.id, i]));
  const byRunId = new Map(runs.map((r) => [r.id, r]));
  const joins = joinGraph(infos, runs);
  // Which run joined each elbow end, so a walk can step through a fitting.
  const joinedElbowEnds = new Map<string, { start?: EndKey; end?: EndKey }>();
  for (const [key, v] of joins) {
    const slot = joinedElbowEnds.get(v.elbowId) ?? {};
    if (v.which === "start") slot.start = key;
    else slot.end = key;
    joinedElbowEnds.set(v.elbowId, slot);
  }
  const elbowAt = (runId: string, which: "start" | "end"): ElbowInfo | null => {
    const j = joins.get(runEnd(runId, which));
    return j ? byElbowId.get(j.elbowId) ?? null : null;
  };

  /** One step from a run: the fitting at its exit end, and the run joined to the fitting's other end. */
  const step = (run: ChainRun, which: "start" | "end") => {
    const exitWhich: "start" | "end" = which === "start" ? "end" : "start";
    const info = elbowAt(run.id, exitWhich);
    if (!info) return null;
    const side = joins.get(runEnd(run.id, exitWhich))!.which;
    const slot = joinedElbowEnds.get(info.elbow.id);
    const otherKey = side === "start" ? slot?.end : slot?.start;
    let next: { run: ChainRun; which: "start" | "end" } | null = null;
    if (otherKey) {
      const otherId = otherKey.slice(0, otherKey.lastIndexOf(":"));
      const otherWhich: "start" | "end" = otherKey.endsWith(":start") ? "start" : "end";
      const r = byRunId.get(otherId);
      if (r) next = { run: r, which: otherWhich };
    }
    return { info, next };
  };

  const memberFor = (info: ElbowInfo): ChainMember => ({
    kind: "fitting",
    id: info.elbow.id,
    type: info.elbow.parentType,
    geom: info.geom,
    elevation: info.elevation,
    width: info.elbow.width,
    height: info.elbow.height,
  });

  const chains: Chain[] = [];
  const visited = new Set<string>();
  const emit = (members: ChainMember[], closed: boolean): Chain | null => {
    if (members.length < 2) return null;
    const first = members[0];
    const chain: Chain = { type: first.type, width: first.width, height: first.height, members, closed };
    for (const m of members) if (m.kind === "run") visited.add(m.id);
    chains.push(chain);
    return chain;
  };

  // Open chains: a run with a free end seeds one, and the walk runs away from that free end.
  for (const run of runs) {
    if (visited.has(run.id)) continue;
    const freeStart = !joins.has(runEnd(run.id, "start"));
    const freeEnd = !joins.has(runEnd(run.id, "end"));
    if (!freeStart && !freeEnd) continue;
    const members: ChainMember[] = [];
    let cur: ChainRun | null = run;
    let which: "start" | "end" = freeStart ? "start" : "end";
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      members.push(runMember(cur, which === "start"));
      const s = step(cur, which);
      if (!s) break;
      members.push(memberFor(s.info));
      if (!s.next) break;
      cur = s.next.run;
      which = s.next.which;
    }
    emit(members, false);
  }

  // Closed loops: every run end joined, so no free end seeds them. The walk returns to its seed.
  for (const seed of runs) {
    if (visited.has(seed.id)) continue;
    const members: ChainMember[] = [];
    let cur: ChainRun | null = seed;
    let which: "start" | "end" = "start";
    const seen = new Set<string>();
    let closed = false;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      members.push(runMember(cur, which === "start"));
      const s = step(cur, which);
      if (!s) break;
      members.push(memberFor(s.info));
      if (!s.next) break;
      if (s.next.run.id === seed.id) { closed = true; break; }
      cur = s.next.run;
      which = s.next.which;
    }
    if (closed) emit(members, true);
  }
  return chains;
}
