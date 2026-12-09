/**
 * Streaming ZIP reader for IFC archives (.ifczip), with no 2 GiB or 4 GiB ceiling of its own.
 *
 * Why this exists: jszip 3.10.2 reads ZIP sizes with a signed 32-bit shift, so an entry of
 * 2 GiB (2,147,483,648 bytes) or more gets a NEGATIVE declared size and jszip throws
 * "Bug : uncompressed data size mismatch" after inflating it correctly. It also reads the whole
 * archive into memory and whole entries into one Uint8Array. This module instead:
 *   - reads only the end-of-central-directory (and the ZIP64 records) and the central directory,
 *   - reads sizes and offsets as unsigned 32-bit or 64-bit numbers (ZIP64 supported),
 *   - inflates through the browser's native DecompressionStream("deflate-raw") straight from
 *     `Blob.slice()`, collecting output into Blob parts (the browser pages large Blobs to disk),
 *     so peak JS memory is a few chunks, not the model,
 *   - counts real bytes against the limit and verifies the CRC-32 and the declared size.
 * Nothing here changes what an IFC archive may contain; it only reads it correctly and keeps
 * the plain-language reason when it cannot.
 */

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

export class ZipReadError extends Error {
  constructor(message: string) { super(message); this.name = "ZipReadError"; }
}

export interface ZipEntryInfo {
  name: string;
  method: number;
  flags: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  isDirectory: boolean;
  encrypted: boolean;
}

export interface ZipAuditLimits {
  maxEntries: number;
  /** Largest single entry accepted (bytes, declared and real). */
  maxEntryBytes: number;
  /** Largest sum of all entries (bytes). */
  maxTotalBytes: number;
  maxRatio: number;
}

/**
 * The splitter indexes the IFC text with 40-bit offsets (ifc-splitter.ts), so it no longer
 * bounds an entry at 4 GiB. This is the same 64 GiB sanity bound the file guard uses for an
 * IFC: a number that cannot be a real model, not a product limit.
 */
export const IFC_ENTRY_MAX_BYTES = 64 * GiB;

export const IFC_ARCHIVE_LIMITS: ZipAuditLimits = {
  maxEntries: 20000,
  maxEntryBytes: IFC_ENTRY_MAX_BYTES,
  maxTotalBytes: 64 * GiB,
  maxRatio: 1000,
};

const num = (v: bigint, what: string): number => {
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new ZipReadError(`The archive declares an impossible ${what}.`);
  return Number(v);
};

async function readRange(blob: Blob, start: number, end: number): Promise<Uint8Array> {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

/** Read the central directory (ZIP and ZIP64) without reading the archive body. */
export async function readZipDirectory(blob: Blob): Promise<ZipEntryInfo[]> {
  const size = blob.size;
  if (size < 22) throw new ZipReadError("The archive is truncated.");
  const tailStart = Math.max(0, size - (22 + 65535 + 20));
  const tail = await readRange(blob, tailStart, size);
  const tv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipReadError("The archive has no central directory (corrupt, truncated, or not a ZIP file).");

  let entries = tv.getUint16(eocd + 10, true);
  let cdSize = tv.getUint32(eocd + 12, true);
  let cdOffset = tv.getUint32(eocd + 16, true);

  if (entries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    // ZIP64: the locator sits 20 bytes before the EOCD and points at the ZIP64 EOCD record.
    const loc = eocd - 20;
    if (loc < 0 || tv.getUint32(loc, true) !== 0x07064b50) throw new ZipReadError("The ZIP64 archive is missing its end locator.");
    const z64Offset = num(tv.getBigUint64(loc + 8, true), "ZIP64 directory offset");
    if (z64Offset + 56 > size) throw new ZipReadError("The ZIP64 directory record is out of range.");
    const z = await readRange(blob, z64Offset, z64Offset + 56);
    const zv = new DataView(z.buffer, z.byteOffset, z.byteLength);
    if (zv.getUint32(0, true) !== 0x06064b50) throw new ZipReadError("The ZIP64 directory record is malformed.");
    entries = num(zv.getBigUint64(32, true), "entry count");
    cdSize = num(zv.getBigUint64(40, true), "directory size");
    cdOffset = num(zv.getBigUint64(48, true), "directory offset");
  }

  if (cdOffset + cdSize > size) throw new ZipReadError("The archive's central directory is out of range.");
  if (cdSize > 512 * MiB) throw new ZipReadError("The archive's central directory is implausibly large.");
  const cd = await readRange(blob, cdOffset, cdOffset + cdSize);
  const dv = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  const decoder = new TextDecoder("utf-8");
  const out: ZipEntryInfo[] = [];
  let p = 0;
  for (let e = 0; e < entries; e++) {
    if (p + 46 > cd.length || dv.getUint32(p, true) !== 0x02014b50) throw new ZipReadError("The archive's central directory is malformed.");
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const crc32 = dv.getUint32(p + 16, true);
    let compressedSize = dv.getUint32(p + 20, true);
    let uncompressedSize = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const cmtLen = dv.getUint16(p + 32, true);
    let localHeaderOffset = dv.getUint32(p + 42, true);
    if (p + 46 + nameLen + extraLen + cmtLen > cd.length) throw new ZipReadError("The archive has a truncated entry record.");
    const name = decoder.decode(cd.subarray(p + 46, p + 46 + nameLen));
    // ZIP64 extra field (id 0x0001): the 64-bit values appear in this fixed order, only for the
    // 32-bit fields that hold 0xFFFFFFFF.
    let x = p + 46 + nameLen;
    const xEnd = x + extraLen;
    while (x + 4 <= xEnd) {
      const id = dv.getUint16(x, true);
      const len = dv.getUint16(x + 2, true);
      if (id === 0x0001) {
        let q = x + 4;
        const need = (cur: number) => {
          if (cur !== 0xffffffff) return cur;
          if (q + 8 > x + 4 + len) throw new ZipReadError(`The ZIP64 record for "${name}" is truncated.`);
          const v = num(dv.getBigUint64(q, true), "entry size or offset");
          q += 8;
          return v;
        };
        uncompressedSize = need(uncompressedSize);
        compressedSize = need(compressedSize);
        localHeaderOffset = need(localHeaderOffset);
      }
      x += 4 + len;
    }
    out.push({
      name, method, flags, crc32, compressedSize, uncompressedSize, localHeaderOffset,
      isDirectory: name.endsWith("/"), encrypted: (flags & 1) !== 0,
    });
    p += 46 + nameLen + extraLen + cmtLen;
  }
  return out;
}

/** Audit the directory (entry count, sizes, ratio, path safety). Returns a reason, or null when fine. */
export function auditZipEntries(entries: ZipEntryInfo[], limits: ZipAuditLimits = IFC_ARCHIVE_LIMITS): string | null {
  if (entries.length > limits.maxEntries) return `The archive has ${entries.length} entries (limit ${limits.maxEntries}).`;
  let total = 0;
  for (const e of entries) {
    const n = e.name;
    if (n.includes("\0") || n.includes("\\") || n.startsWith("/") || /^[A-Za-z]:/.test(n) || n.split("/").includes("..")) {
      return "The archive contains an unsafe path.";
    }
    if (e.isDirectory) continue;
    if (e.uncompressedSize > limits.maxEntryBytes) {
      return `"${e.name}" is ${(e.uncompressedSize / GiB).toFixed(2)} GiB when extracted, above the ${(limits.maxEntryBytes / GiB).toFixed(2)} GiB sanity bound for one IFC model.`;
    }
    total += e.uncompressedSize;
    if (total > limits.maxTotalBytes) return "The archive is too large when extracted.";
    if (e.compressedSize > 0 && e.uncompressedSize / e.compressedSize > limits.maxRatio) {
      return `"${e.name}" has an implausible compression ratio (possible zip bomb).`;
    }
  }
  return null;
}

let crcTable: Uint32Array | null = null;
function crc32Update(crc: number, chunk: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  const t = crcTable;
  let c = crc;
  for (let i = 0; i < chunk.length; i++) c = t[(c ^ chunk[i]) & 0xff] ^ (c >>> 8);
  return c;
}

export interface InflateOptions {
  maxBytes?: number;
  signal?: AbortSignal;
  onProgress?: (bytesOut: number, totalBytes: number) => void;
}

const ARENA = 16 * MiB;
const ROLL = 128 * MiB;

/**
 * Inflate one entry to a Blob. Stored entries are returned as a slice of the source (no copy).
 * Deflate entries stream through DecompressionStream; output settles into a new Blob every
 * ROLL bytes so the browser can page it out of the JS heap.
 */
export async function inflateEntryToBlob(source: Blob, entry: ZipEntryInfo, opts: InflateOptions = {}): Promise<Blob> {
  const maxBytes = opts.maxBytes ?? IFC_ENTRY_MAX_BYTES;
  if (entry.encrypted) throw new ZipReadError(`"${entry.name}" is password-protected, which is not supported.`);
  if (entry.method !== 0 && entry.method !== 8) {
    throw new ZipReadError(`"${entry.name}" uses compression method ${entry.method}, which is not supported (only stored and deflate).`);
  }
  if (entry.uncompressedSize > maxBytes) {
    throw new ZipReadError(`"${entry.name}" is ${(entry.uncompressedSize / GiB).toFixed(2)} GiB when extracted, above the ${(maxBytes / GiB).toFixed(2)} GiB limit.`);
  }
  const head = await readRange(source, entry.localHeaderOffset, entry.localHeaderOffset + 30);
  const hv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  if (head.length < 30 || hv.getUint32(0, true) !== 0x04034b50) throw new ZipReadError(`The data for "${entry.name}" is damaged (bad local header).`);
  const dataStart = entry.localHeaderOffset + 30 + hv.getUint16(26, true) + hv.getUint16(28, true);
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > source.size) throw new ZipReadError(`The archive is truncated inside "${entry.name}".`);
  const body = source.slice(dataStart, dataEnd);

  if (entry.method === 0) {
    if (entry.compressedSize !== entry.uncompressedSize) throw new ZipReadError(`"${entry.name}" is damaged (stored sizes disagree).`);
    return body;
  }

  if (typeof DecompressionStream === "undefined") {
    throw new ZipReadError("This browser cannot unpack large archives (it has no DecompressionStream). Use a current Chrome, Edge, Firefox or Safari.");
  }
  const reader = body.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts: BlobPart[] = [];
  const rolled: Blob[] = [];
  let pending = 0;
  let arena = new Uint8Array(ARENA);
  let used = 0;
  let total = 0;
  let crc = 0xffffffff;
  // Settle finished output into its own Blob every ROLL bytes. The browser moves a
  // Blob's bytes out of the JS heap, so peak heap stays near ROLL instead of the
  // whole inflated entry — that is what lets a multi-GiB entry unpack at all.
  const flush = () => {
    if (used) { parts.push(arena.slice(0, used)); pending += used; used = 0; }
    if (pending >= ROLL) {
      rolled.push(new Blob(parts, { type: "application/octet-stream" }));
      parts.length = 0;
      pending = 0;
    }
  };
  try {
    for (;;) {
      if (opts.signal?.aborted) throw new ZipReadError("Unpacking was cancelled.");
      let r: ReadableStreamReadResult<Uint8Array>;
      try { r = await reader.read(); }
      catch (e: any) {
        throw new ZipReadError(`"${entry.name}" is damaged: its compressed data could not be decompressed${e?.message ? ` (${e.message})` : ""}.`);
      }
      if (r.done) break;
      const chunk = r.value;
      total += chunk.length;
      if (total > maxBytes) throw new ZipReadError(`"${entry.name}" inflated past the ${(maxBytes / GiB).toFixed(2)} GiB limit.`);
      crc = crc32Update(crc, chunk);
      let off = 0;
      while (off < chunk.length) {
        if (used === ARENA) { flush(); arena = new Uint8Array(ARENA); }
        const n = Math.min(ARENA - used, chunk.length - off);
        arena.set(chunk.subarray(off, off + n), used);
        used += n; off += n;
      }
      opts.onProgress?.(total, entry.uncompressedSize);
    }
  } catch (e) {
    try { await reader.cancel(); } catch { /* */ }
    parts.length = 0;
    rolled.length = 0;
    throw e;
  }
  flush();
  if (total !== entry.uncompressedSize) {
    throw new ZipReadError(`"${entry.name}" is damaged: it inflated to ${total} bytes but the archive declares ${entry.uncompressedSize}.`);
  }
  if (((crc ^ 0xffffffff) >>> 0) !== entry.crc32) {
    throw new ZipReadError(`"${entry.name}" is damaged: its checksum does not match.`);
  }
  return new Blob([...rolled, ...parts], { type: "application/octet-stream" });
}

/**
 * Unpack every .ifc entry of an .ifczip / .zip into Files (disk-backed Blobs, no whole-model
 * Uint8Array). Shallowest paths first.
 */
export async function unpackIfcArchive(
  archive: Blob,
  archiveName: string,
  opts: { limits?: ZipAuditLimits; signal?: AbortSignal; onProgress?: (msg: string) => void; lastModified?: number } = {},
): Promise<File[]> {
  const limits = opts.limits ?? IFC_ARCHIVE_LIMITS;
  const dir = await readZipDirectory(archive);
  const reason = auditZipEntries(dir, limits);
  if (reason) throw new ZipReadError(reason);
  const ifc = dir.filter((e) => !e.isDirectory && /\.ifc$/i.test(e.name));
  if (!ifc.length) throw new ZipReadError(`No .ifc model found inside "${archiveName}".`);
  ifc.sort((a, b) => a.name.split("/").length - b.name.split("/").length || a.name.localeCompare(b.name));
  const files: File[] = [];
  let done = 0;
  for (let i = 0; i < ifc.length; i++) {
    const e = ifc[i];
    const leaf = e.name.split("/").pop() || `${archiveName.replace(/\.(ifczip|zip)$/i, "")}.ifc`;
    const remaining = limits.maxTotalBytes - done;
    const blob = await inflateEntryToBlob(archive, e, {
      maxBytes: Math.min(limits.maxEntryBytes, remaining),
      signal: opts.signal,
      onProgress: (n, tot) => opts.onProgress?.(
        `Unpacking ${i + 1}/${ifc.length}: ${leaf} ${(n / MiB).toFixed(0)} of ${(tot / MiB).toFixed(0)} MB…`,
      ),
    });
    done += blob.size;
    if (!blob.size) continue;
    files.push(new File([blob], leaf, { type: "application/octet-stream", lastModified: opts.lastModified ?? Date.now() }));
  }
  if (!files.length) throw new ZipReadError(`All IFC entries inside "${archiveName}" were empty.`);
  return files;
}
