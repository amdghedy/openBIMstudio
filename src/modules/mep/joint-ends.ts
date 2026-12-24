/**
 * Which ends of an MEP run are joined to a fitting.
 *
 * The joint healer trims a run's end to the elbow's tangent point, which puts the run's end face
 * exactly on the elbow's own end face. Two coincident faces shaded edge-on are what made a joint
 * show a dark slash across it. The run mesh is drawn a hair short at a joined end so its end face
 * sits inside the fitting instead; the stored geometry is untouched, so run lengths, schedules and
 * exports keep the values the properties palette shows.
 *
 * Pure module: the healer writes, the mesh builder reads.
 */
export type RunEnds = { start: boolean; end: boolean };

const joined = new Map<string, RunEnds>();

/** How far inside the fitting a joined end is drawn: far enough that the two faces are no longer
 *  coincident, small enough to be invisible at any camera the viewer reaches. */
export const JOINT_INSET = 0.002;

export function clearJoinedRunEnds(): void {
  joined.clear();
}

export function markJoinedRunEnd(id: string, which: "start" | "end"): void {
  const cur = joined.get(id) ?? { start: false, end: false };
  joined.set(id, { start: cur.start || which === "start", end: cur.end || which === "end" });
}

export function joinedRunEnds(id: string): RunEnds {
  return joined.get(id) ?? { start: false, end: false };
}

/** How many run ends the last healer pass marked, by run type. A diagnostic: the count is
 *  published on the document element so a proof run can read it without a console. */
let lastCount: Record<string, number> = {};

export function setJoinedEndCount(byType: Record<string, number>): void {
  lastCount = byType;
  const total = Object.values(byType).reduce((a, b) => a + b, 0);
  const text = Object.keys(byType).sort().map((k) => `${k}:${byType[k]}`).join(" ");
  try {
    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-mep-joined", String(total));
      document.documentElement.setAttribute("data-mep-joined-by-type", text || "none");
    }
  } catch { /* no document (unit tests) */ }
}

export function joinedEndCount(): Record<string, number> {
  return { ...lastCount };
}
