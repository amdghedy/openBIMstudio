/**
 * What a CSD move has to translate, so the model lands where the preview said.
 *
 * The panel previews one lateral/elevation shift per run and the apply used to
 * hand that shift to transformElements with `follow`, which carries connected
 * MEP parts along and re-aims elbows. On runs the router created - which are
 * joined by fittings - that machinery moved the runs' own ends again after the
 * translation: a run shown moving 0.05 m up received 0.10 m, and a straight
 * 12 m run came out with its ends 0.45 m apart across the section.
 *
 * The fix is to decide the whole translation here, as data: the moved runs plus
 * every fitting that sits on one of them, each with the same delta. Applying
 * those as plain translations leaves nothing for the follow pass to fix up.
 */

export interface CsdTranslationMove {
  id: string;
  dx: number;
  dz: number;
  dy: number;
}

interface TranslateElement {
  id: string;
  type: string;
  params?: {
    start?: number[];
    end?: number[];
    point?: number[];
    elevation?: number;
    endElevation?: number;
  };
}

/** A fitting whose centre sits this close to a run's centreline moves with it. */
const ON_RUN_TOL = 0.25;

function distanceToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  if (len2 <= 1e-12) return Math.hypot(px - ax, pz - az);
  let t = ((px - ax) * dx + (pz - az) * dz) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

/**
 * The runs' moves, plus the fittings that ride on them.
 *
 * A fitting already named by a move keeps that move; a fitting sitting on more
 * than one moved run takes the first, because two runs joined by a fitting move
 * together in a coordinated section.
 */
export function csdTranslationPlan(
  moves: CsdTranslationMove[],
  elements: TranslateElement[],
): CsdTranslationMove[] {
  const plan: CsdTranslationMove[] = [];
  const seen = new Set<string>();
  const byId = new Map(elements.map((e) => [e.id, e]));
  for (const mv of moves) {
    if (!byId.has(mv.id) || seen.has(mv.id)) continue;
    seen.add(mv.id);
    plan.push({ id: mv.id, dx: mv.dx, dz: mv.dz, dy: mv.dy });
  }
  for (const el of elements) {
    if (el.type !== "fitting" || seen.has(el.id)) continue;
    const point = el.params?.point;
    if (!Array.isArray(point) || point.length < 2) continue;
    const owner = plan.find((mv) => {
      const run = byId.get(mv.id);
      const s = run?.params?.start, e = run?.params?.end;
      if (!Array.isArray(s) || !Array.isArray(e)) return false;
      return distanceToSegment(Number(point[0]), Number(point[1]), Number(s[0]), Number(s[1]), Number(e[0]), Number(e[1])) <= ON_RUN_TOL;
    });
    if (!owner) continue;
    seen.add(el.id);
    plan.push({ id: el.id, dx: owner.dx, dz: owner.dz, dy: owner.dy });
  }
  return plan;
}
