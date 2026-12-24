/**
 * Unit configuration vocabulary + validation (Batch 1b).
 *
 * Pure and dependency-free so the project-document schema
 * (modules/projects/project-schema.ts) can validate a stored
 * `ProjectDoc.unitsConfig` on load without pulling the units service
 * (and its i18n import) into the schema layer, and so node tests can
 * exercise the round-trip directly. src/core/units.ts re-exports
 * these types, so existing `from "../core/units"` imports keep
 * working unchanged.
 */

export type UnitSystem =
  | "metric-mm"      // mm / m² / m³ / kg — common in EU, CN, JP
  | "metric-cm"      // cm / m² / m³ / kg — common in FR, ES, IT
  | "metric-m"       // m / m² / m³ / kg  — international, IFC-native
  | "imperial-in"    // in / ft² / ft³ / lb
  | "imperial-ft";   // ft / ft² / ft³ / lb

export type LengthUnit = "mm" | "cm" | "m" | "ft" | "in" | "ft-in";
export type AreaUnit = "mm2" | "cm2" | "m2" | "ft2" | "in2";
export type VolumeUnit = "mm3" | "cm3" | "m3" | "ft3" | "in3" | "l";
export type MassUnit = "g" | "kg" | "t" | "lb" | "oz";
export type AngleUnit = "deg" | "rad" | "grad";
export type TemperatureUnit = "C" | "F" | "K";

export interface UnitConfig {
  length: LengthUnit;
  area: AreaUnit;
  volume: VolumeUnit;
  mass: MassUnit;
  angle: AngleUnit;
  temperature: TemperatureUnit;
}

/**
 * The detailed per-project unit choice stored on the project
 * document (Batch 1b): the system bundle plus every per-kind
 * override, exactly as the units service holds them. The coarse
 * `ProjectDoc.units` ("metric" | "imperial") stays as the legacy /
 * Project Info family label and is kept in step with this.
 */
export interface ProjectUnitsConfig {
  system: UnitSystem;
  config: UnitConfig;
}

export const UNIT_SYSTEM_PRESETS: Record<UnitSystem, UnitConfig> = {
  "metric-mm":    { length: "mm", area: "m2",  volume: "m3",  mass: "kg", angle: "deg", temperature: "C" },
  "metric-cm":    { length: "cm", area: "m2",  volume: "m3",  mass: "kg", angle: "deg", temperature: "C" },
  "metric-m":     { length: "m",  area: "m2",  volume: "m3",  mass: "kg", angle: "deg", temperature: "C" },
  "imperial-in":  { length: "in", area: "ft2", volume: "ft3", mass: "lb", angle: "deg", temperature: "F" },
  "imperial-ft":  { length: "ft", area: "ft2", volume: "ft3", mass: "lb", angle: "deg", temperature: "F" },
};

const LENGTH_UNITS: readonly string[] = ["mm", "cm", "m", "ft", "in", "ft-in"];
const AREA_UNITS: readonly string[] = ["mm2", "cm2", "m2", "ft2", "in2"];
const VOLUME_UNITS: readonly string[] = ["mm3", "cm3", "m3", "ft3", "in3", "l"];
const MASS_UNITS: readonly string[] = ["g", "kg", "t", "lb", "oz"];
const ANGLE_UNITS: readonly string[] = ["deg", "rad", "grad"];
const TEMPERATURE_UNITS: readonly string[] = ["C", "F", "K"];

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/**
 * Validate an untrusted stored project units config. Returns a
 * normalized copy, or null when it cannot be trusted (the caller
 * then falls back to the coarse family — never a guessed config).
 *
 * A missing per-kind field is filled from the system preset (a
 * config written before that kind existed); a present-but-unknown
 * value rejects the whole config, because silently substituting a
 * different unit would change what every readout in the project
 * means without saying so.
 */
export function validateProjectUnitsConfig(raw: unknown): ProjectUnitsConfig | null {
  if (!isRecord(raw)) return null;
  const system = raw.system;
  if (typeof system !== "string" || !(system in UNIT_SYSTEM_PRESETS)) return null;
  const preset = UNIT_SYSTEM_PRESETS[system as UnitSystem];
  const rawConfig = raw.config === undefined ? {} : raw.config;
  if (!isRecord(rawConfig)) return null;
  const pick = <T extends string>(
    key: keyof UnitConfig, allowed: readonly string[], fallback: T,
  ): T | null => {
    const v = rawConfig[key];
    if (v === undefined) return fallback;
    return typeof v === "string" && allowed.includes(v) ? (v as T) : null;
  };
  const length = pick("length", LENGTH_UNITS, preset.length);
  const area = pick("area", AREA_UNITS, preset.area);
  const volume = pick("volume", VOLUME_UNITS, preset.volume);
  const mass = pick("mass", MASS_UNITS, preset.mass);
  const angle = pick("angle", ANGLE_UNITS, preset.angle);
  const temperature = pick("temperature", TEMPERATURE_UNITS, preset.temperature);
  if (!length || !area || !volume || !mass || !angle || !temperature) return null;
  return {
    system: system as UnitSystem,
    config: { length, area, volume, mass, angle, temperature },
  };
}

/** The coarse family a detailed config belongs to (its length unit decides). */
export function unitFamilyOf(config: Pick<UnitConfig, "length">): "metric" | "imperial" {
  return config.length === "ft" || config.length === "in" || config.length === "ft-in"
    ? "imperial"
    : "metric";
}

export interface ResolvedProjectUnits {
  config: ProjectUnitsConfig;
  /** Where the config came from. */
  source: "detailed" | "legacy-coarse" | "current-display";
  /**
   * True when the document does not yet carry this config (legacy
   * migration, an invalid stored config, or a coarse label out of
   * step with the detailed one), so the caller should write it back
   * on the next save rather than re-deriving it on every open.
   */
  needsSave: boolean;
}

/**
 * Decide the units a project opens with (Batch 1b):
 *   1. a valid detailed `unitsConfig` in the document wins outright;
 *   2. else the legacy coarse family is applied the way
 *      applyProjectUnitFamily always has — switching family only
 *      when the display is in the other one, so a metric-cm region
 *      profile survives opening a metric project;
 *   3. else (no units recorded at all) the current display stands
 *      and is adopted into the document on save, like the
 *      documentation mirror adoption.
 */
export function resolveProjectUnits(
  doc: { units?: unknown; unitsConfig?: unknown },
  current: ProjectUnitsConfig,
): ResolvedProjectUnits {
  const detailed = validateProjectUnitsConfig(doc.unitsConfig);
  if (detailed) {
    return {
      config: detailed,
      source: "detailed",
      // A coarse label disagreeing with the detailed config is
      // repaired to the detailed family on the next save.
      needsSave: doc.units !== unitFamilyOf(detailed.config),
    };
  }
  const coarse = doc.units === "imperial" || doc.units === "metric" ? doc.units : null;
  if (coarse) {
    const imperialNow = unitFamilyOf(current.config) === "imperial";
    if (coarse === "imperial" && !imperialNow) {
      return {
        config: {
          system: "imperial-ft",
          config: { ...UNIT_SYSTEM_PRESETS["imperial-ft"], length: "ft-in" },
        },
        source: "legacy-coarse",
        needsSave: true,
      };
    }
    if (coarse === "metric" && imperialNow) {
      return {
        config: { system: "metric-m", config: { ...UNIT_SYSTEM_PRESETS["metric-m"] } },
        source: "legacy-coarse",
        needsSave: true,
      };
    }
    // Already in the project's family: keep the exact display
    // (metric-cm, imperial-in, …) and record it as the detailed
    // config — that recording is the migration.
    return {
      config: { system: current.system, config: { ...current.config } },
      source: "legacy-coarse",
      needsSave: true,
    };
  }
  return {
    config: { system: current.system, config: { ...current.config } },
    source: "current-display",
    needsSave: true,
  };
}
