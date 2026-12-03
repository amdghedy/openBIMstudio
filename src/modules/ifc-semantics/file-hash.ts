/**
 * Cache key for a whole imported file.
 *
 * FNV-1a over every (size / 250k)-th byte, plus the file name and size. Sampling
 * keeps the hash cheap on a 150 MB model, where the whole file is not something
 * we want to touch twice.
 *
 * The file is read in 1 MB blocks instead of `file.arrayBuffer()`: the old
 * version allocated the entire file (150 MB for a large model) just to hash it,
 * and that allocation happened at the very start of the import — on the path
 * where running out of memory is the failure mode. The bytes hashed are
 * unchanged, so existing cache entries still match.
 */
export async function hashFileKey(file: File): Promise<string> {
  const size = file.size;
  const step = Math.max(1, Math.floor(size / 250_000));
  let h = 0x811c9dc5;
  const BLOCK = 1 << 20;
  for (let start = 0; start < size; start += BLOCK) {
    const end = Math.min(size, start + BLOCK);
    const buf = new Uint8Array(await file.slice(start, end).arrayBuffer());
    // First sample at or after `start` (samples are at 0, step, 2*step, ...).
    let i = Math.ceil(start / step) * step;
    for (; i < end; i += step) {
      h ^= buf[i - start];
      h = Math.imul(h, 0x01000193);
    }
  }
  return `${file.name}|${size}|${(h >>> 0).toString(16)}`;
}
