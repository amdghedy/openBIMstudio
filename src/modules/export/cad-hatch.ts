/**
 * BIM fill pattern → DXF HATCH pattern definition (Batch 8 Wave 2,
 * closing the Batch 4 deferral "DXF hatch export name-only").
 *
 * Before this module a patterned poché exported as a HATCH carrying
 * only the pattern NAME ("concrete", "ANSI31"): a receiving CAD
 * package substituted its own definition — or nothing, for names it
 * does not ship — so the fill the sheet showed was not the fill the
 * DXF described. Now every built-in pattern carries real DXF pattern
 * line families (angle / base / offset / dashes, group 53/43/44/45/
 * 46/79/49) scaled to drawing units, and user fill patterns convert
 * their exact line families.
 *
 * Exactness, stated plainly:
 *   - exact families: concrete, brick, steel, glass, wood (tile
 *     library), ANSI31, EARTH, BRICK (detail library), and every user
 *     pattern (its families ARE the definition);
 *   - approximated families (reported at export): earth, insulation,
 *     sand (tile), CONCRETE, INSULATION (detail) — stipple/sine/V
 *     patterns a DXF line-family definition cannot reproduce; the
 *     hatch boundary, name and spacing are real, the motif is the
 *     closest family approximation;
 *   - unknown pattern ids keep name-only HATCH and are reported, so
 *     a foreign pattern is never silently solidified or dropped.
 *
 * Units: families below are paper millimetres (the tile/detail
 * libraries' own basis). `unitScale` converts paper mm to the
 * drawing's units for this hatch: paper-space sheet export passes
 * hatchScale/viewportScale (≈1, paper-true), model-space view export
 * passes hatchScale (×1000 already in mm) or hatchScale/1000 in
 * metres. The returned families are in drawing units and the HATCH
 * is written at angle 0 / scale 1 (the writer's "baked" form), so no
 * reader applies the transform twice.
 */
import type { UserFillPattern } from "../fill-patterns/types";

export interface CadHatchFamily {
  /** Radians, pattern space (DXF group 53 is written in degrees). */
  angle: number;
  base: [number, number];
  offset: [number, number];
  /** Signed dash lengths in drawing units (+dash, −gap, 0 dot). */
  dashes: number[];
}

export interface CadHatchPattern {
  /** DXF pattern name (group 2). */
  name: string;
  solid: boolean;
  /** Real pattern definition; absent only for solid/unknown. */
  patternLines?: CadHatchFamily[];
  /** Motif approximated by families (stipple/sine/V patterns). */
  approximated?: boolean;
  /** Pattern id not recognised: name-only HATCH, reported by caller. */
  unknown?: boolean;
}

interface FamilySpec {
  angleDeg: number;
  base: [number, number];
  offset: [number, number];
  dashes?: number[];
}

const F = (
  angleDeg: number, base: [number, number], offset: [number, number],
  dashes?: number[],
): FamilySpec => ({ angleDeg, base, offset, dashes });

/**
 * Built-in pattern families in paper mm, derived from the tile /
 * detail libraries' own geometry (views/hatch-patterns tile segments,
 * detail-patterns generators) so spacing matches what the sheet drew.
 */
const BUILTIN_FAMILIES: Record<string, { families: FamilySpec[]; approximated?: boolean }> = {
  // Tile 8×8 cross-diagonal: lines x−y=8n and x+y=8n.
  concrete: { families: [F(45, [0, 0], [8, 0]), F(-45, [0, 0], [8, 0])] },
  // Tile 20×12 running bond: courses every 6, staggered joints.
  brick: {
    families: [
      F(0, [0, 0], [0, 6]),
      F(90, [0, 0], [10, 6], [6, -6]),
    ],
  },
  // Tile 10×10 short diagonal strokes + dots: closest family motif.
  earth: {
    families: [F(45, [0, 0], [5, 0], [4.24, -5.9])],
    approximated: true,
  },
  // Tile 4×4 dense cross-diagonal.
  steel: { families: [F(45, [0, 0], [4, 0]), F(-45, [0, 0], [4, 0])] },
  // Tile 10×4 grain: horizontals every 2, ring marks every 5.
  wood: { families: [F(0, [0, 1], [0, 2]), F(90, [2, 0], [5, 0])] },
  // Batt V-shape: no line-family form; crosshatch at the V pitch.
  insulation: {
    families: [F(50.19, [0, 0], [10, 0]), F(-50.19, [0, 0], [10, 0])],
    approximated: true,
  },
  // Dots on a 6×6 tile: dot family (0-length dash) rows every 3.
  sand: {
    families: [F(0, [1, 1], [0, 3], [0, -3])],
    approximated: true,
  },
  // Tile 6×6 single diagonal.
  glass: { families: [F(45, [0, 0], [6, 0])] },
  // Detail library (spacing in the generators, mm at scale 1).
  ANSI31: { families: [F(45, [0, 0], [-2.121, 2.121])] },
  EARTH: {
    families: [
      F(45, [0, 0], [-2.828, 2.828]),
      F(135, [0, 0], [-2.828, -2.828]),
    ],
  },
  BRICK: {
    families: [
      F(0, [0, 0], [0, 3]),
      F(90, [0, 0], [3.5, 3], [3, -3]),
    ],
  },
  CONCRETE: {
    families: [F(0, [0, 0], [0, 4], [0, -4])],
    approximated: true,
  },
  INSULATION: {
    families: [F(0, [0, 0], [0, 5])],
    approximated: true,
  },
};

/** DXF pattern name for a BIM pattern id (upper-case, DXF-safe). */
export function cadHatchName(patternId: string): string {
  const name = String(patternId ?? "")
    .toUpperCase().replace(/[^A-Z0-9_$-]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 31);
  return name || "SOLID";
}

function scaleFamilies(
  specs: FamilySpec[], unitScale: number,
): CadHatchFamily[] {
  const k = Number.isFinite(unitScale) && unitScale > 0 ? unitScale : 1;
  return specs.map((s) => ({
    angle: (s.angleDeg * Math.PI) / 180,
    base: [s.base[0] * k, s.base[1] * k] as [number, number],
    offset: [s.offset[0] * k, s.offset[1] * k] as [number, number],
    dashes: (s.dashes ?? []).map((d) => d * k),
  }));
}

/**
 * Resolve one scene hatch pattern to a DXF HATCH definition.
 * `unitScale` = drawing units per paper millimetre for this hatch.
 * A user pattern wins over a built-in with the same id: the stored
 * project pattern is what the author drew with, and either way the
 * exported definition is real, never name-only.
 */
export function cadHatchPattern(
  patternId: string,
  unitScale: number,
  userPatterns: readonly UserFillPattern[] = [],
): CadHatchPattern {
  const id = String(patternId ?? "");
  if (!id || id === "none" || id === "poche" || /^solid$/i.test(id)) {
    return { name: "SOLID", solid: true };
  }
  const user = userPatterns.find((p) => p.id === id);
  if (user) {
    const k = Number.isFinite(unitScale) && unitScale > 0 ? unitScale : 1;
    // A drafting pattern's spacing is paper mm (unitScale applies as
    // for built-ins); a model pattern's spacing is model mm, so in a
    // paper-space sheet it shrinks by the viewport scale — the caller
    // passes that already folded into unitScale via hatchScale, and
    // model patterns carry hatchScale = view scale like drafting
    // ones, so one conversion serves both. See sheet-to-cad.
    const families: FamilySpec[] = user.lines
      .filter((l) => l.spacingMm > 0)
      .map((l) => {
        const rad = (l.angleDeg * Math.PI) / 180;
        const nx = -Math.sin(rad), ny = Math.cos(rad);
        const off = l.offsetMm ?? 0;
        return F(
          l.angleDeg,
          [nx * off, ny * off],
          [nx * l.spacingMm, ny * l.spacingMm],
          l.dashMm?.length ? [...l.dashMm] : undefined,
        );
      });
    if (families.length) {
      return {
        name: cadHatchName(user.name || user.id),
        solid: false,
        patternLines: scaleFamilies(families, k),
      };
    }
    return { name: cadHatchName(user.name || user.id), solid: false, unknown: true };
  }
  const builtin = BUILTIN_FAMILIES[id];
  if (builtin) {
    return {
      name: cadHatchName(id),
      solid: false,
      patternLines: scaleFamilies(builtin.families, unitScale),
      ...(builtin.approximated ? { approximated: true } : {}),
    };
  }
  return { name: cadHatchName(id), solid: false, unknown: true };
}

/** Built-in pattern ids that carry a real DXF definition (test pin). */
export function cadHatchBuiltinIds(): string[] {
  return Object.keys(BUILTIN_FAMILIES);
}
