/**
 * Whether a drawing should open with its block references kept native.
 *
 * Kept native, a reference stays one entity and its definition is resolved on
 * demand. Expanded, every reference is copied out into primitives, and that
 * copy is what runs a 2 GB machine out of memory: his 16 MB drawing pinned
 * 1.82 GB and crashed after 171 s before it ever printed "Loaded:".
 *
 * The decision has to be made before the file is read, so it uses the only
 * signal available then, the file's size on disk. The user's own NATIVEBLOCKS
 * ON/OFF wins over this default in both directions.
 */

/** Files at or above this size open with block references kept native. */
export const NATIVE_BLOCKS_AUTO_BYTES = 8 * 1024 * 1024;

export type NativeBlocksChoice = "on" | "off" | "auto";

/** Reads the stored choice. Anything but an explicit ON/OFF means auto. */
export function nativeBlocksChoice(stored: string | null | undefined): NativeBlocksChoice {
  if (stored === "1") return "on";
  if (stored === "0") return "off";
  return "auto";
}

/** Does this file open with block references kept native? */
export function nativeBlocksFor(choice: NativeBlocksChoice, sizeBytes?: number): boolean {
  if (choice === "on") return true;
  if (choice === "off") return false;
  return (sizeBytes ?? 0) >= NATIVE_BLOCKS_AUTO_BYTES;
}

/**
 * What a read did with the drawing's blocks, for the import summary and the
 * "Loaded:" line: the count the user can check against the drawing, and which
 * of the two shapes the reader produced.
 */
export function blockSummary(refs: number, definitions: number): string {
  if (refs > 0) return `${refs} block references kept native from ${definitions} block definitions`;
  if (definitions > 0) return `block references expanded from ${definitions} block definitions`;
  return "no block definitions";
}

/** One line for the NATIVEBLOCKS command, including what AUTO will do next. */
export function nativeBlocksStatus(choice: NativeBlocksChoice): string {
  const mb = Math.round(NATIVE_BLOCKS_AUTO_BYTES / (1024 * 1024));
  if (choice === "on") return "ON — block references stay native when a DWG/DXF is opened, whatever its size.";
  if (choice === "off") return "OFF — block references are expanded when a file is opened, whatever its size.";
  return `AUTO — a file of ${mb} MB or more opens with block references kept native, a smaller one expands them. NATIVEBLOCKS ON or OFF overrides this.`;
}
