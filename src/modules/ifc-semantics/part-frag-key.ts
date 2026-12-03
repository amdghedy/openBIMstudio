/**
 * Cache key for one split part's FRAG.
 *
 * A repeat import of the same large IFC re-splits the file, but the splitter is
 * deterministic: part N comes out byte-identical to last time. Keying the FRAG
 * cache on the part's own bytes therefore makes a hit mean "this exact part
 * already converted", with no cache-version constant to bump and no way for a
 * stale entry to survive a splitter change — a changed splitter produces
 * different bytes, hence a different key.
 *
 * Sampled FNV-1a (same shape as `hashFileKey`): a 40 MB part is hashed in a few
 * milliseconds because only every (size / 250k)-th byte is read, and the length
 * is part of the key.
 */
export function partFragKey(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  const step = Math.max(1, Math.floor(bytes.length / 250_000));
  for (let i = 0; i < bytes.length; i += step) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193);
  }
  return `split-part|${bytes.length}|${(h >>> 0).toString(16)}`;
}
