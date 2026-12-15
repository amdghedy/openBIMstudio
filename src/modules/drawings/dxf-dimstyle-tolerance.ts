import type { DxfDimStyle } from "./dxf-types";

export type DimToleranceMode = "none" | "symmetrical" | "deviation" | "limits";

/** DIMTP and DIMTM are signed; the lower limit subtracts DIMTM. */
export interface DimTolerance {
  mode: DimToleranceMode;
  upper: number;
  lower: number;
}

/** Native DXF metadata stays outside the serialized project object. */
const tolerances = new WeakMap<DxfDimStyle, DimTolerance>();

export function readDxfDimTolerance(style: DxfDimStyle): DimTolerance | undefined {
  const settings = tolerances.get(style);
  return settings ? { ...settings } : undefined;
}

export function writeDxfDimTolerance(style: DxfDimStyle, settings: DimTolerance): void {
  tolerances.set(style, { ...settings });
}
