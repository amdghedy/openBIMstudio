/**
 * The two pieces of a BCF viewpoint that have to say something real: the
 * camera that frames the clash, and the visibility exceptions that name the
 * elements a reader can match.
 *
 * Both used to be written badly for native geometry: the exceptions repeated
 * each component as a bare <Component/> because the only identifier they
 * carried was an IfcGuid, and native elements have none, so the block named
 * nothing; and no camera was written at all, so a viewer selected the elements
 * and never moved to them. Split out here so both are testable without the
 * whole writer.
 */

export interface BcfComponentRefLike {
  ifcGuid?: string;
  authoringToolId?: string;
  originatingSystem?: string;
}

export interface BcfCameraStateLike {
  position: { x: number; y: number; z: number };
  direction: { x: number; y: number; z: number };
  up: { x: number; y: number; z: number };
  fieldOfView?: number;
}

const xmlEscape = (s: string): string =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * A camera for a clash topic, taken from the clash's own geometry.
 *
 * Without one, a viewer opens the topic with the right elements selected and no
 * idea where they are: it selects them but never frames them. The union of the
 * two element boxes gives the extent, the clash point gives the centre, and the
 * distance is set so both elements sit inside a 50-degree view.
 */
export function cameraFromClash(c: { boxA: any; boxB: any; point: any }): BcfCameraStateLike | null {
  try {
    const a = c.boxA, b = c.boxB;
    if (!a || !b || !a.min || !b.min) return null;
    const min = {
      x: Math.min(a.min.x, b.min.x), y: Math.min(a.min.y, b.min.y), z: Math.min(a.min.z, b.min.z),
    };
    const max = {
      x: Math.max(a.max.x, b.max.x), y: Math.max(a.max.y, b.max.y), z: Math.max(a.max.z, b.max.z),
    };
    // Frame from the union box's own centre: the clash point can sit well off
    // centre (a clash at one end of a long wall), and a camera aimed at the
    // point would then cut the far element out of the picture.
    const centre = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
    const extent = Math.max(max.x - min.x, max.y - min.y, max.z - min.z, 0.5);
    // Half-extent / tan(25 degrees) leaves the union box inside a 50-degree view.
    const distance = (extent / 2) / Math.tan((25 * Math.PI) / 180) * 1.15;
    const dir = { x: -0.5773, y: -0.5773, z: -0.5773 }; // looking down the (+1,+1,+1) diagonal
    return {
      position: {
        x: centre.x - dir.x * distance,
        y: centre.y - dir.y * distance,
        z: centre.z - dir.z * distance,
      },
      direction: dir,
      up: { x: 0, y: 1, z: 0 },
      fieldOfView: 50,
    };
  } catch { return null; }
}

/**
 * The Visibility exceptions, naming what a reader can match.
 *
 * The block used to repeat each selection component as a bare <Component/>: the
 * only identifier it carried was an IfcGuid, and native geometry has none, so a
 * native clash exported exceptions that named nothing at all. A blank exception
 * is worse than no exception, so a component without any identifier is dropped
 * and the block disappears when nothing identifiable is left.
 */
export function exceptionsBlock(selection: BcfComponentRefLike[]): string {
  const refs = selection
    .map((c) => {
      const attrs = [
        c.ifcGuid ? ` IfcGuid="${xmlEscape(c.ifcGuid)}"` : "",
        c.authoringToolId ? ` AuthoringToolId="${xmlEscape(c.authoringToolId)}"` : "",
        c.originatingSystem ? ` OriginatingSystem="${xmlEscape(c.originatingSystem)}"` : "",
      ].join("");
      return attrs.trim() ? `        <Component${attrs}/>` : null;
    })
    .filter((x): x is string => !!x);
  if (!refs.length) return "";
  return `    <Visibility DefaultVisibility="false">
      <Exceptions>
${refs.join("\n")}
      </Exceptions>
    </Visibility>
`;
}

