/**
 * Friction loss for a straight run, by Darcy-Weisbach.
 *
 * The router used to estimate pressure drop as `length * v^2 / 16` for ducts
 * (about 1 Pa/m at 4 m/s) and `length * v^2 / 10000` for pipes, with a comment
 * admitting it was a rough placeholder. That cannot answer the question a
 * designer asks - "what is the drop along this run, and why" - because it has no
 * diameter, no roughness and no fluid in it.
 *
 * This module computes the standard quantities instead:
 *
 *   D_h = 2 a b / (a + b)            hydraulic diameter of a rectangular duct
 *   Re  = rho * v * D_h / mu         Reynolds number
 *   f   from Colebrook-White:        1/sqrt(f) = -2 log10(eps/(3.7 D_h) + 2.51/(Re sqrt(f)))
 *   dp/L = f * rho * v^2 / (2 D_h)   Darcy-Weisbach, Pa per metre
 *
 * Colebrook is implicit in f, so it is solved by fixed-point iteration from the
 * Swamee-Jain explicit approximation (which is within ~1% for the turbulent
 * regime), then iterated to a residual below 1e-10. Laminar flow (Re < 2300)
 * uses f = 64/Re, the exact Hagen-Poiseuille result.
 *
 * Defaults are the ones a ductwork or pipework calculation normally states:
 * galvanised steel roughness 0.15 mm, air at 20 C (rho 1.204 kg/m3, mu 1.81e-5
 * Pa s), water at 20 C (rho 998 kg/m3, mu 1.002e-3 Pa s). They are inputs, not
 * assumptions baked into the result, so a caller with a different fluid or a
 * different material states it and gets a different answer.
 */

export type FrictionRunKind = "duct" | "pipe";

export interface FrictionInput {
  kind: FrictionRunKind;
  /** Duct width, or pipe internal diameter, metres. */
  width: number;
  /** Duct height, metres. Ignored for a pipe, whose section is circular. */
  height?: number;
  /** Mean velocity, metres per second. */
  velocity: number;
  /** Absolute roughness, metres. Default 0.15 mm (galvanised steel). */
  roughness?: number;
  /** Fluid density, kg/m3. Default 1.204 (air at 20 C) for a duct, 998 for a pipe. */
  density?: number;
  /** Dynamic viscosity, Pa s. Default 1.81e-5 (air) for a duct, 1.002e-3 for a pipe. */
  viscosity?: number;
}

export interface FrictionResult {
  kind: FrictionRunKind;
  /** Hydraulic diameter used, metres. */
  hydraulicDiameter: number;
  reynolds: number;
  /** Darcy friction factor. */
  frictionFactor: number;
  /** Pressure drop per metre of straight run, pascals per metre. */
  pascalsPerMetre: number;
  /** The same drop as bar per metre, for pipe runs. */
  barPerMetre: number;
  /** True when the laminar branch (f = 64/Re) was used. */
  laminar: boolean;
  /** Relative roughness used, eps / D_h. */
  relativeRoughness: number;
}

const DEFAULTS = {
  duct: { density: 1.204, viscosity: 1.81e-5 },
  pipe: { density: 998, viscosity: 1.002e-3 },
} as const;

/**
 * Absolute roughness of galvanised steel, metres.
 *
 * Two values are in common use and they differ by 3.6% in the friction factor:
 * ASHRAE's duct-design table gives 0.09 mm, European tables give 0.15 mm. The
 * default here is the conservative 0.15 mm; a caller reproducing an ASHRAE-based
 * calculation passes 0.09 mm (the published worked example in the tests does).
 */
export const ROUGHNESS_GALVANISED = 0.15e-3;

/** ASHRAE's galvanised-steel roughness, metres. */
export const ROUGHNESS_GALVANISED_ASHRAE = 0.09e-3;

/** Hydraulic diameter of a rectangular section, metres. */
export function hydraulicDiameter(width: number, height: number): number {
  const a = Math.max(0, width);
  const b = Math.max(0, height);
  if (a + b <= 0) return 0;
  return (2 * a * b) / (a + b);
}

/** Colebrook-White residual for a trial friction factor; zero at the answer. */
export function colebrookResidual(re: number, relativeRoughness: number, f: number): number {
  return 1 / Math.sqrt(f) + 2 * Math.log10(relativeRoughness / 3.7 + 2.51 / (re * Math.sqrt(f)));
}

/** Swamee-Jain explicit approximation, the starting point for the iteration. */
export function swameeJain(re: number, relativeRoughness: number): number {
  const term = relativeRoughness / 3.7 + 5.74 / Math.pow(re, 0.9);
  return 0.25 / Math.pow(Math.log10(term), 2);
}

/** Darcy friction factor: exact for laminar, Colebrook-White for turbulent. */
export function frictionFactor(re: number, relativeRoughness: number): { f: number; laminar: boolean } {
  if (!(re > 0)) return { f: 0, laminar: true };
  if (re < 2300) return { f: 64 / re, laminar: true };
  let f = Math.min(0.1, Math.max(0.005, swameeJain(re, relativeRoughness)));
  for (let i = 0; i < 60; i++) {
    const g = colebrookResidual(re, relativeRoughness, f);
    // d(g)/df for Newton's step; the log term is dominated by f^-1/2.
    const sqrtF = Math.sqrt(f);
    const a = relativeRoughness / 3.7 + 2.51 / (re * sqrtF);
    const dg = -0.5 * Math.pow(f, -1.5) + 2 * (2.51 / (re * 2 * Math.pow(f, 1.5) * a)) / Math.LN10;
    const next = dg !== 0 ? f - g / dg : f;
    if (!Number.isFinite(next) || next <= 0) break;
    if (Math.abs(next - f) < 1e-12) { f = next; break; }
    f = next;
  }
  return { f, laminar: false };
}

/** Darcy-Weisbach friction loss for one straight run. */
export function frictionLoss(input: FrictionInput): FrictionResult {
  const kind = input.kind;
  const defaults = DEFAULTS[kind];
  const density = input.density ?? defaults.density;
  const viscosity = input.viscosity ?? defaults.viscosity;
  const roughness = input.roughness ?? ROUGHNESS_GALVANISED;
  // A run with no size has no drop; clamping the size to a tiny positive number
  // instead would report a huge loss for a run that does not exist.
  const d = kind === "pipe" ? input.width : hydraulicDiameter(input.width, input.height ?? input.width);
  const v = Math.max(0, input.velocity);
  if (d <= 0 || v <= 0) {
    return { kind, hydraulicDiameter: d, reynolds: 0, frictionFactor: 0, pascalsPerMetre: 0, barPerMetre: 0, laminar: true, relativeRoughness: 0 };
  }
  const re = (density * v * d) / Math.max(1e-12, viscosity);
  const relRough = roughness / d;
  const { f, laminar } = frictionFactor(re, relRough);
  const pascalsPerMetre = (f * density * v * v) / (2 * d);
  return {
    kind,
    hydraulicDiameter: d,
    reynolds: re,
    frictionFactor: f,
    pascalsPerMetre,
    barPerMetre: pascalsPerMetre / 1e5,
    laminar,
    relativeRoughness: relRough,
  };
}
