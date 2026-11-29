/**
 * Wall sweeps & reveals — public barrel + boot.
 *
 * Registers the sweep/reveal service (returned to the boot step, which
 * registers it on ctx.features.wallSweeps),
 * and provides the "Add Wall Sweep" command.
 */

import { generateWallSweep, generateAllWallSweeps } from "./geometry";
import { getProfile, listProfiles, listProfileOptions, BUILTIN_PROFILES } from "./types";
import type { WallSweepPlacement, SweepProfile } from "./types";

export * from "./types";
export { generateWallSweep, generateAllWallSweeps, generateRevealCutter } from "./geometry";

/** Public WallSweep service. */
export interface WallSweepService {
  listProfiles(): Array<{ id: string; label: string }>;
  getProfile(id: string): SweepProfile | null;
  generateSweep(
    wallStart: [number, number],
    wallEnd: [number, number],
    wallThickness: number,
    wallHeight: number,
    wallElevation: number,
    placement: WallSweepPlacement,
  ): ReturnType<typeof generateWallSweep> | null;
}

let installed = false;
let service: WallSweepService | null = null;

export function setupWallSweeps(): WallSweepService {
  if (installed && service) return service;
  installed = true;

  const svc: WallSweepService = {
    listProfiles: listProfileOptions,
    getProfile,
    generateSweep: generateWallSweep,
  };

  service = svc;
  console.log("[wall-sweeps] ready. 6 built-in profiles (baseboard, cornice, wainscot, reveal).");

  return svc;
}

export function isWallSweepsReady(): boolean {
  return installed;
}
