/**
 * ZIP inflate with a real, byte-counted limit (P0-08).
 *
 * `guardZipDirectory()` in file-guard.ts audits only the *declared*
 * central-directory sizes — declared sizes can lie, and a lying header
 * passes the audit and only fails (if at all) by OOM while inflating.
 * The old `expandIfcSources()` path then called `entry.async("uint8array")`,
 * which inflates the whole entry before any size is checked.
 *
 * This module inflates through JSZip's `internalStream("uint8array")`
 * and counts every chunk as it arrives. As soon as the running total
 * exceeds `maxBytes` the stream is paused, the accumulated chunks are
 * discarded, and the caller gets a typed rejection — the over-limit
 * entry is never materialised as a `File`, never handed to the IFC
 * parser, and never counted toward the archive total.
 *
 * Honest limit: this bounds the *accumulated* inflated bytes, which is
 * what the browser actually has to hold. A zip bomb whose compressed
 * data expands to far more than `maxBytes` is stopped at `maxBytes`
 * plus one chunk, not at its full expansion. It does not bound the
 * decompressor's own transient working set, and it cannot help a
 * single entry that is legitimately larger than the limit — that entry
 * is rejected, not streamed to disk.
 *
 * Dependency-free (no THREE / ctx), so the Node test suites can compile
 * and exercise it directly, like step-preflight.
 */
import { DEFAULT_ZIP_LIMITS } from "../../core/file-guard";

/** Minimal shape of a JSZip entry, for the browser and for tests. */
export interface ZipEntryLike {
  name?: string;
  internalStream?: (type: string) => {
    on: (evt: string, fn: (...args: any[]) => void) => any;
    pause: () => void;
    resume: () => void;
  };
  async?: (type: string) => Promise<Uint8Array>;
}

/** Error message (or null) for an inflated size that exceeds the bound. */
export function checkInflatedEntrySize(
  entryName: string,
  actualBytes: number,
  maxBytes: number = DEFAULT_ZIP_LIMITS.maxEntryBytes,
): string | null {
  if (!Number.isFinite(actualBytes) || actualBytes < 0) {
    return `IFC archive entry "${entryName}" has an invalid inflated size (${actualBytes}).`;
  }
  if (actualBytes > maxBytes) {
    return (
      `IFC archive entry "${entryName}" inflated to ${(actualBytes / (1024 * 1024)).toFixed(1)} MB, ` +
      `above the ${(maxBytes / (1024 * 1024)).toFixed(1)} MB inflate limit. ` +
      `The declared size in the archive cannot be trusted, so the entry was rejected before it was opened.`
    );
  }
  return null;
}

/**
 * Inflate one ZIP entry, counting bytes as they arrive. Rejects as soon
 * as the running total exceeds `maxBytes`; the partial chunks are
 * discarded. Falls back to `entry.async()` (with a post-inflate check)
 * only for entries that do not expose `internalStream` — e.g. a mock
 * or a future JSZip build without it.
 */
export async function inflateZipEntryWithLimit(
  entry: ZipEntryLike,
  maxBytes: number,
  entryName = entry.name ?? "entry",
): Promise<Uint8Array> {
  if (typeof entry.internalStream === "function") {
    return new Promise<Uint8Array>((resolve, reject) => {
      const chunks: Uint8Array[] = [];
      let total = 0;
      let settled = false;
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        chunks.length = 0;
        reject(err);
      };
      let helper: ReturnType<NonNullable<ZipEntryLike["internalStream"]>>;
      try {
        helper = entry.internalStream!("uint8array");
      } catch (e) {
        fail(e instanceof Error ? e : new Error(String(e)));
        return;
      }
      helper
        .on("data", (data: Uint8Array) => {
          if (settled) return;
          const bytes = data instanceof Uint8Array ? data : new Uint8Array(data as any);
          total += bytes.byteLength;
          if (total > maxBytes) {
            try { helper.pause(); } catch { /* */ }
            fail(new Error(checkInflatedEntrySize(entryName, total, maxBytes) ?? "inflate limit exceeded"));
            return;
          }
          chunks.push(bytes);
        })
        .on("error", (err: any) => {
          fail(err instanceof Error ? err : new Error(`Failed to inflate "${entryName}": ${String(err)}`));
        })
        .on("end", () => {
          if (settled) return;
          settled = true;
          const out = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) { out.set(c, off); off += c.byteLength; }
          chunks.length = 0;
          resolve(out);
        });
      try { helper.resume(); } catch (e) {
        fail(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }
  if (typeof entry.async === "function") {
    const bytes = await entry.async("uint8array");
    const problem = checkInflatedEntrySize(entryName, bytes.byteLength, maxBytes);
    if (problem) throw new Error(problem);
    return bytes;
  }
  throw new Error(`IFC archive entry "${entryName}" cannot be inflated (no stream or async API).`);
}

/**
 * Same byte-counted inflate as `inflateZipEntryWithLimit`, but the result is a
 * Blob assembled from the stream's chunks. No single contiguous buffer is ever
 * allocated, so an entry larger than the engine's typed-array ceiling (about
 * 2 GiB in some browsers) and the extra full copy a Uint8Array needs are both
 * avoided; the browser can keep large Blobs on disk.
 */
export async function inflateZipEntryToBlob(
  entry: ZipEntryLike,
  maxBytes: number,
  entryName = entry.name ?? "entry",
): Promise<Blob> {
  if (typeof entry.internalStream !== "function") {
    const bytes = await inflateZipEntryWithLimit(entry, maxBytes, entryName);
    return new Blob([bytes as BlobPart], { type: "application/octet-stream" });
  }
  return new Promise<Blob>((resolve, reject) => {
    let total = 0;
    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    let helper: ReturnType<NonNullable<ZipEntryLike["internalStream"]>>;
    try {
      helper = entry.internalStream!("uint8array");
    } catch (e) {
      fail(e instanceof Error ? e : new Error(String(e)));
      return;
    }
    // Fold small chunks into ~64 MiB Blobs as they arrive so the live array of
    // JS buffers stays short and the browser can move the bytes out of the heap.
    const FOLD = 64 * 1024 * 1024;
    let pending: Uint8Array[] = [];
    let pendingBytes = 0;
    const blobs: Blob[] = [];
    const fold = () => {
      if (!pending.length) return;
      blobs.push(new Blob(pending as BlobPart[], { type: "application/octet-stream" }));
      pending = [];
      pendingBytes = 0;
    };
    helper
      .on("data", (data: Uint8Array) => {
        if (settled) return;
        const bytes = data instanceof Uint8Array ? data : new Uint8Array(data as any);
        total += bytes.byteLength;
        if (total > maxBytes) {
          try { helper.pause(); } catch { /* */ }
          pending = [];
          blobs.length = 0;
          fail(new Error(checkInflatedEntrySize(entryName, total, maxBytes) ?? "inflate limit exceeded"));
          return;
        }
        pending.push(bytes);
        pendingBytes += bytes.byteLength;
        if (pendingBytes >= FOLD) fold();
      })
      .on("error", (err: any) => {
        pending = [];
        blobs.length = 0;
        fail(err instanceof Error ? err : new Error(`Failed to inflate "${entryName}": ${String(err)}`));
      })
      .on("end", () => {
        if (settled) return;
        settled = true;
        fold();
        resolve(new Blob(blobs, { type: "application/octet-stream" }));
      });
    try { helper.resume(); } catch (e) {
      fail(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

/** Remaining per-entry budget once `alreadyInflatedBytes` of the archive total are spent. */
export function remainingInflateBudget(
  maxEntryBytes: number,
  alreadyInflatedBytes: number,
  maxTotalBytes: number = DEFAULT_ZIP_LIMITS.maxTotalBytes,
): number {
  return Math.max(0, Math.min(maxEntryBytes, maxTotalBytes - alreadyInflatedBytes));
}
