/**
 * Whether the optional import inventory may read this file's source bytes.
 *
 * The inventory (entity report, per-entity fidelity pass, MEP port graph) needs
 * the source bytes again, so it costs the model's size a second time in the JS
 * heap. On a multi-GB model that read is the one that kills the tab, and none of
 * the inventory is needed to open the model, so above the bound it is skipped
 * entirely rather than attempted and abandoned.
 *
 * It lives here, apart from the importer, so the bound can be tested without a
 * browser: no one imports a 520 MB file to watch an early return.
 */
export const INVENTORY_MAX_SOURCE_MB = 512;

/** False when the source is too large to read again for the optional inventory. */
export function shouldReadInventorySource(sizeMB: number): boolean {
  return Number.isFinite(sizeMB) && sizeMB <= INVENTORY_MAX_SOURCE_MB;
}
