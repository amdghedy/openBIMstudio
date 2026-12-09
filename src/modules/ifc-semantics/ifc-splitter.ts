/**
 * Browser-safe IFC (STEP) splitter for models too large for one web-ifc heap.
 *
 * Port of scripts/ifc-split.mjs (offline splitter) to a dependency-free,
 * async module that works in the browser (source = File/Blob slices) and in
 * Node tests (source = a Uint8Array). The file is never materialised whole:
 * pass 1 streams it in 32 MB chunks and records a compact per-entity index
 * (about 10 bytes per entity id), then each output part is assembled from
 * raw source byte ranges plus small ASCII rewrites of the header and the
 * relationship lines.
 *
 * Split rule (same as the offline splitter): each part holds a share of the
 * products plus everything they reference (placements, shape
 * representations, mapped sources, property sets, quantities), so geometry,
 * names and properties survive. Shared geometry used by products in several
 * parts is copied into each of them. All parts keep the original
 * coordinates, so they line up when linked origin to origin.
 * Spatial/aggregate/property relationships are rewritten per part; other
 * relationship types are not carried over (reported in the result).
 */

export interface SplitSource {
  /** Total byte length. */
  readonly size: number;
  /** Read [offset, offset+length) as bytes. */
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** Wrap a browser Blob/File (reads via slice().arrayBuffer(), disk-backed). */
export function blobSource(blob: Blob): SplitSource {
  return {
    size: blob.size,
    async read(offset: number, length: number): Promise<Uint8Array> {
      const end = Math.min(blob.size, offset + length);
      return new Uint8Array(await blob.slice(offset, end).arrayBuffer());
    },
  };
}

/** Wrap an in-memory byte array (tests, small files). */
export function bytesSource(bytes: Uint8Array): SplitSource {
  return {
    size: bytes.length,
    async read(offset: number, length: number): Promise<Uint8Array> {
      return bytes.subarray(offset, Math.min(bytes.length, offset + length));
    },
  };
}

export interface SplitProgress {
  /** 0..1 within the current phase. */
  frac: number;
  /** Human-readable phase, e.g. "indexing" or "assembling part 3". */
  phase: string;
}

export interface SplitPart {
  /** 1-based part number. */
  index: number;
  /** Full IFC bytes of this part (header + DATA section). */
  bytes: Uint8Array;
  /** Products (elements) whose closure lives in this part. */
  products: number;
  /** Relationship lines rewritten into this part. */
  rels: number;
}

export interface SplitOptions {
  /**
   * Target maximum part size in MB (default 150). A function is read at every
   * part boundary, so the caller can shrink the parts as it learns how this
   * machine and this model handle them (the importer does: a part that fails
   * with a timeout is retried at half the size, and the queued parts follow).
   */
  partMB?: number | (() => number);
  /** Original file name, used for the FILE_NAME rewrite (optional). */
  baseName?: string;
  onProgress?: (p: SplitProgress) => void;
  /** Informational notes (skipped relationship types, part summaries). */
  onInfo?: (message: string) => void;
}

const CHUNK = 32 * 1024 * 1024;
/**
 * Longest stretch of synchronous parse work before the splitter hands the tab
 * back to the browser. Indexing a 150 MB model scans ~1.3M lines; without this
 * the whole pass is one task and the tab cannot paint or take input for the
 * duration (a live 150 MB import showed ~47 s before the first part started).
 */
const SLICE_MS = 12;
/**
 * Line-count bound on the same slice. The time bound alone makes the yield
 * depend on machine speed: a fast machine finishes a small file before 12 ms
 * ever elapse, so the pass never hands the tab back and a test that counts
 * event-loop turns sees none. A file with more than this many lines always
 * yields at least once, whatever the hardware.
 */
const SLICE_LINES = 16384;

/**
 * Hand control back to the event loop.
 *
 * `await` on a resolved promise only drains microtasks — the browser still
 * never gets a frame. A macrotask does. `scheduler.yield()` is the cheap path
 * where it exists; MessageChannel posts a macrotask without the 4 ms nested
 * `setTimeout(0)` clamp, which matters when a pass yields hundreds of times.
 */
const yieldToUi: () => Promise<void> = (() => {
  const g: any = globalThis as any;
  if (g.scheduler && typeof g.scheduler.yield === "function") return () => g.scheduler.yield();
  // Node (tests): setImmediate is a macrotask with no clamp and no lingering handle.
  if (typeof g.setImmediate === "function") return () => new Promise<void>((r) => g.setImmediate(r));
  if (typeof MessageChannel === "function") {
    let ch: MessageChannel | null = null;
    let resolve: (() => void) | null = null;
    return () => new Promise<void>((r) => {
      if (!ch) {
        ch = new MessageChannel();
        ch.port1.onmessage = () => { const f = resolve; resolve = null; f?.(); };
      }
      resolve = r;
      ch.port2.postMessage(0);
    });
  }
  return () => new Promise<void>((r) => setTimeout(r, 0));
})();

const nowMs = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());
const REL_OK = /^IFCREL(DEFINESBYPROPERTIES|CONTAINEDINSPATIALSTRUCTURE|AGGREGATES|DEFINESBYTYPE|ASSOCIATESMATERIAL)$/;
const SKIP = new Set([
  "IFCCARTESIANPOINT", "IFCPOLYLOOP", "IFCFACEOUTERBOUND", "IFCFACE", "IFCDIRECTION", "IFCPROPERTYSINGLEVALUE",
  "IFCQUANTITYLENGTH", "IFCQUANTITYAREA", "IFCQUANTITYVOLUME", "IFCQUANTITYWEIGHT", "IFCQUANTITYCOUNT", "IFCLOCALPLACEMENT",
  "IFCAXIS2PLACEMENT3D", "IFCCARTESIANTRANSFORMATIONOPERATOR3D", "IFCMAPPEDITEM", "IFCSHAPEREPRESENTATION",
  "IFCPRODUCTDEFINITIONSHAPE", "IFCPROPERTYSET", "IFCELEMENTQUANTITY", "IFCREPRESENTATIONMAP", "IFCSTYLEDITEM",
  "IFCFACETEDBREP", "IFCCLOSEDSHELL", "IFCCONNECTEDFACESET",
]);

function latin1Decoder(): (b: Uint8Array) => string {
  try {
    const dec = new TextDecoder("iso-8859-1");
    return (b) => dec.decode(b);
  } catch {
    // No TextDecoder / no latin1 label: bytes 0..255 map 1:1 anyway.
    return (b) => {
      let s = "";
      for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
      return s;
    };
  }
}

/** Encode a string as latin1 bytes (for rewritten header / rel lines). */
function latin1Bytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out[i] = c < 256 ? c : 63; /* '?' for chars outside latin1 */
  }
  return out;
}

/**
 * Split an IFC file into self-contained parts. Yields one part at a time so
 * the caller can convert + release each part before the next is assembled.
 */
export async function* splitIfcParts(
  source: SplitSource,
  opts: SplitOptions = {},
): AsyncGenerator<SplitPart> {
  const size = source.size;
  // Offsets are split into a 32-bit low word and an 8-bit high word, so files
  // beyond 4 GiB index correctly (up to 1 TiB, far past any file a browser can
  // read). There is no size ceiling below that.
  if (size >= 2 ** 40) throw new Error("File is over 1 TiB; the splitter indexes with 40-bit offsets.");
  const partBytesNow = (): number =>
    Math.max(0.01, (typeof opts.partMB === "function" ? opts.partMB() : opts.partMB) ?? 150) * 1024 * 1024;
  const onProgress = opts.onProgress ?? (() => {});
  const decode = latin1Decoder();

  // ── Pass 1: index every entity (id -> byte offset, type), find products and relationships ──
  const MAXID_GUESS = Math.ceil(size / 36) + 1000;
  let offs = new Uint32Array(MAXID_GUESS);
  let offsHi = new Uint8Array(MAXID_GUESS);
  let types = new Uint16Array(MAXID_GUESS);
  const typeIdx = new Map<string, number>([["", 0]]);
  const typeNames: string[] = [""];
  const tid = (name: string): number => {
    let i = typeIdx.get(name);
    if (i === undefined) {
      i = typeNames.length;
      typeIdx.set(name, i);
      typeNames.push(name);
    }
    return i;
  };
  const grow = (id: number) => {
    let n = offs.length;
    while (n <= id) n = Math.ceil(n * 1.5);
    const o2 = new Uint32Array(n); o2.set(offs); offs = o2;
    const h2 = new Uint8Array(n); h2.set(offsHi); offsHi = h2;
    const t2 = new Uint16Array(n); t2.set(types); types = t2;
  };
  const products: number[] = [];
  const rels: number[] = [];
  const skippedRelTypes = new Map<string, number>();
  let PDS = -1, maxId = 0, entities = 0;
  let headerEnd = 0;

  {
    let pos = 0, carry = "", carryStart = 0;
    while (pos < size) {
      const n = Math.min(CHUNK, size - pos);
      const bytes = await source.read(pos, n);
      const text = carry + decode(bytes);
      const baseOff = carryStart;
      let i = 0;
      const L = text.length;
      let lastNl = text.lastIndexOf("\n");
      if (pos + n < size && lastNl < 0) { carry = text; pos += n; continue; }
      const end = pos + n < size ? lastNl + 1 : L;
      let sliceStart = nowMs();
      let sinceCheck = 0;
      while (i < end) {
        let j = text.indexOf("\n", i);
        if (j < 0 || j >= end) j = end;
        if (text.charCodeAt(i) === 35 /* # */) {
          const eq = text.indexOf("=", i + 1);
          const id = Number(text.slice(i + 1, eq));
          if (!Number.isFinite(id) || id < 0) { i = j + 1; continue; }
          if (id >= offs.length) grow(id);
          const paren = text.indexOf("(", eq);
          const tname = paren > eq ? text.slice(eq + 1, paren).trim() : "";
          const absOff = baseOff + i;
          offs[id] = absOff % 4294967296;
          offsHi[id] = Math.floor(absOff / 4294967296);
          const t = tid(tname);
          types[id] = t;
          if (id > maxId) maxId = id;
          entities++;
          if (!headerEnd) headerEnd = baseOff + i;
          if (tname === "IFCPRODUCTDEFINITIONSHAPE") PDS = t;
          else if (tname.startsWith("IFCREL")) {
            if (REL_OK.test(tname)) rels.push(id);
            else skippedRelTypes.set(tname, (skippedRelTypes.get(tname) ?? 0) + 1);
          } else if (PDS > 0 && !SKIP.has(tname) && j - i < 2000) {
            const line = text.slice(i, j);
            const re = /#(\d+)/g;
            let m: RegExpExecArray | null;
            while ((m = re.exec(line))) {
              const r = Number(m[1]);
              if (r < id && types[r] === PDS) { products.push(id); break; }
            }
          }
        }
        i = j + 1;
        // Every 1024 lines, give the browser a frame if this slice has run long
        // (or has covered enough lines that the time check is not enough).
        if ((++sinceCheck & 0x3ff) === 0 && (sinceCheck >= SLICE_LINES || nowMs() - sliceStart >= SLICE_MS)) {
          await yieldToUi();
          sliceStart = nowMs();
          sinceCheck = 0;
        }
      }
      carry = text.slice(end);
      carryStart = baseOff + end;
      pos += n;
      onProgress({ frac: pos / size, phase: "indexing" });
    }
  }

  if (!products.length) {
    throw new Error("No products with geometry found; nothing to split.");
  }
  const onInfo = opts.onInfo ?? (() => {});
  onInfo(`indexed ${entities} entities, ${products.length} products, ${rels.length} relationships kept`);
  if (skippedRelTypes.size) {
    onInfo("relationship types not carried over: " + [...skippedRelTypes].map(([k, v]) => `${k} x${v}`).join(", "));
  }

  // ── line access with a small read cache ──
  const CACHE = 4 * 1024;
  // Blob.slice().arrayBuffer() is not free: on a deployed origin a 256 KB
  // read of a local file measured ~215 ms (vs ~1 ms on a localhost page),
  // so the per-call overhead, not the bytes, is what a large split pays for.
  // Measured on the live site with a 150 MB / 80,000-product IFC: 1,155 block
  // reads of 256 KB = 441 s inside arrayBuffer(), 90% of the split's wall
  // time. 4 MB blocks cut that to ~79 reads for the same file, and the cache
  // stays bounded at 32 MB.
  const BLOCK = 4 * 1024 * 1024;
  const MAX_BLOCKS = 8;
  const blocks = new Map<number, Uint8Array>();
  async function getBlock(bi: number): Promise<Uint8Array> {
    const hit = blocks.get(bi);
    if (hit) { blocks.delete(bi); blocks.set(bi, hit); return hit; }
    const start = bi * BLOCK;
    const b = await source.read(start, Math.min(BLOCK, size - start));
    blocks.set(bi, b);
    if (blocks.size > MAX_BLOCKS) blocks.delete(blocks.keys().next().value as number);
    return b;
  }
  async function cachedRead(o: number, len: number): Promise<Uint8Array> {
    const end = Math.min(size, o + len);
    const b0 = Math.floor(o / BLOCK);
    const b1 = Math.floor((end - 1) / BLOCK);
    if (b0 === b1) {
      const blk = await getBlock(b0);
      return blk.subarray(o - b0 * BLOCK, end - b0 * BLOCK);
    }
    const out = new Uint8Array(end - o);
    let w = 0;
    for (let bi = b0; bi <= b1; bi++) {
      const blk = await getBlock(bi);
      const from = Math.max(o, bi * BLOCK) - bi * BLOCK;
      const to = Math.min(end, (bi + 1) * BLOCK) - bi * BLOCK;
      out.set(blk.subarray(from, to), w);
      w += to - from;
    }
    return out;
  }
  let cacheBase = -1;
  let cacheBuf: Uint8Array = new Uint8Array(0);
  async function readLineBytes(id: number): Promise<Uint8Array | null> {
    const o = offsHi[id] * 4294967296 + offs[id];
    if (!o && id !== 0 && types[id] === 0) return null;
    for (;;) {
      if (cacheBase < 0 || o < cacheBase || o >= cacheBase + cacheBuf.length) {
        cacheBuf = await cachedRead(o, CACHE);
        cacheBase = o;
      }
      const rel = o - cacheBase;
      let semi = -1;
      for (let k = rel; k < cacheBuf.length; k++) {
        if (cacheBuf[k] === 59 /* ; */) { semi = k; break; }
      }
      if (semi >= 0) return cacheBuf.subarray(rel, semi + 1);
      if (cacheBase + cacheBuf.length >= size) return cacheBuf.subarray(rel, cacheBuf.length);
      if (rel === 0 && cacheBuf.length === CACHE) {
        // Line longer than the cache window: read with a doubling buffer.
        let len = CACHE * 2;
        for (;;) {
          const b = await source.read(o, len);
          let s = -1;
          for (let k = 0; k < b.length; k++) if (b[k] === 59) { s = k; break; }
          if (s >= 0) return b.subarray(0, s + 1);
          if (b.length < len) return b;
          len *= 2;
        }
      }
      cacheBase = -1;
    }
  }
  async function readLineText(id: number): Promise<string | null> {
    const b = await readLineBytes(id);
    return b === null ? null : decode(b);
  }

  // ── header (rewritten FILE_NAME) ──
  const baseSafe = (opts.baseName ?? "model").replace(/[^\x20-\x7e]/g, "_");
  let headerBytes: Uint8Array | null = null;
  async function getHeader(): Promise<Uint8Array> {
    if (headerBytes) return headerBytes;
    const raw = decode(await source.read(0, Math.min(headerEnd, 1 << 20)));
    const renamed = raw.replace(/FILE_NAME\('[^']*'/, `FILE_NAME('${baseSafe}_part'`);
    headerBytes = latin1Bytes(renamed);
    return headerBytes;
  }

  // ── product -> part assignment by closure size ──
  const stamp = new Uint16Array(maxId + 1); // first part (1-based) that received this entity
  const productPart = new Uint16Array(maxId + 1);
  const isProduct = new Uint8Array(maxId + 1);
  for (const p of products) isProduct[p] = 1;
  const isRelType = (t: number) => typeNames[t].startsWith("IFCREL");
  // Entities shared by several parts (spatial chain, units, contexts, type
  // geometry) are copied into each part, so one part number per entity is
  // not enough: membership beyond the first part is tracked sparsely.
  const shared = new Map<number, Set<number>>();
  const inPart = (id: number, partN: number): boolean => {
    if (stamp[id] === partN) return true;
    return shared.get(id)?.has(partN) ?? false;
  };
  const markInPart = (id: number, partN: number): void => {
    if (stamp[id] === 0) stamp[id] = partN;
    else if (stamp[id] !== partN) {
      let s = shared.get(id);
      if (!s) { s = new Set(); shared.set(id, s); }
      s.add(partN);
    }
  };

  /**
   * Per-part byte sink. Lines come from the shared read cache as subarrays,
   * so holding them would pin every cached block of the whole file in the
   * heap. Bytes are copied into a small arena that is moved into a Blob
   * when full: browsers keep Blobs outside the JS heap (disk-backed when
   * large), so assembling every part of a multi-GB model before the
   * relationship pass does not need the model's size in RAM.
   */
  class PartSink {
    private blobs: Blob[] = [];
    private arena: Uint8Array | null = null;
    private len = 0;
    private static readonly ARENA = 1 << 20;
    write(b: Uint8Array): void {
      if (b.length > PartSink.ARENA) { this.flushArena(); this.blobs.push(new Blob([b.slice()])); return; }
      if (!this.arena) this.arena = new Uint8Array(PartSink.ARENA);
      if (this.len + b.length > PartSink.ARENA) this.flushArena();
      this.arena.set(b, this.len);
      this.len += b.length;
    }
    private flushArena(): void {
      if (this.arena && this.len) { this.blobs.push(new Blob([this.arena.slice(0, this.len)])); this.len = 0; }
    }
    async toBytes(): Promise<Uint8Array> {
      this.flushArena();
      const out = new Uint8Array(await new Blob(this.blobs).arrayBuffer());
      this.blobs = [];
      this.arena = null;
      return out;
    }
  }
  interface PartBuf { n: number; sink: PartSink; bytes: number; products: number[]; }
  const parts: PartBuf[] = [];
  async function newPart(): Promise<PartBuf> {
    const hdr = await getHeader();
    const p: PartBuf = { n: parts.length + 1, sink: new PartSink(), bytes: hdr.length, products: [] };
    p.sink.write(hdr);
    parts.push(p);
    return p;
  }

  // Closure lines of one root, as [offset,length] source ranges (hex-packed
  // in two parallel arrays would be slower; a flat number[] of [id] is
  // enough: ranges are re-read from the source at flush time).
  async function closureIds(root: number, part: PartBuf, out: number[]): Promise<number> {
    const stack = [root];
    let added = 0;
    while (stack.length) {
      const id = stack.pop() as number;
      if (inPart(id, part.n)) continue;
      if (id !== root && (isProduct[id] || isRelType(types[id]))) continue;
      const line = await readLineText(id);
      if (line == null) continue;
      markInPart(id, part.n);
      out.push(id);
      added += line.length + 1;
      const re = /#(\d+)/g;
      let m: RegExpExecArray | null;
      re.lastIndex = line.indexOf("=") + 1;
      while ((m = re.exec(line))) {
        const r = Number(m[1]);
        if (r !== id && !inPart(r, part.n) && types[r] !== 0) stack.push(r);
      }
    }
    return added;
  }

  const NL = latin1Bytes("\n");
  const pending: number[] = []; // entity ids whose lines belong to `part`
  let pendingBytes = 0;
  async function flush(p: PartBuf): Promise<void> {
    for (const id of pending) {
      const lb = await readLineBytes(id);
      if (!lb) continue;
      p.sink.write(lb); p.sink.write(NL);
      p.bytes += lb.length + 1;
    }
    pending.length = 0;
    pendingBytes = 0;
  }

  let part = await newPart();
  onProgress({ frac: 0, phase: "assembling parts" });
  for (let k = 0; k < products.length; k++) {
    const pid = products[k];
    if (part.bytes + pendingBytes > partBytesNow()) {
      await flush(part);
      part = await newPart();
    }
    productPart[pid] = part.n;
    part.products.push(pid);
    pendingBytes += await closureIds(pid, part, pending);
    if (pending.length > 20000) await flush(part);
    if (k % 50000 === 0) onProgress({ frac: k / products.length, phase: `assembling part ${part.n}` });
  }
  await flush(part);

  // ── relationships, filtered to each part's products / psets ──
  const relRe = /^#(\d+)=(IFC[A-Z]+)\('([^']*)',(#\d+),([^,]*),([^,]*),(?:\(([^)]*)\),(#\d+)|(#\d+),\(([^)]*)\))\);$/;
  const relCount = new Array<number>(parts.length).fill(0);
  const writtenRel = new Set<string>();
  // Non-aggregate rels first: they pull their relating side (storey, type,
  // pset) into each part. Aggregates come after and iterate to a fixpoint,
  // because an aggregate's members (site, building, storey) are only
  // stamped into a part once a deeper rel has pulled them in.
  const aggRels: number[] = [];
  const plainRels: number[] = [];
  for (const rid of rels) {
    (typeNames[types[rid]] === "IFCRELAGGREGATES" ? aggRels : plainRels).push(rid);
  }
  async function applyRel(rid: number): Promise<boolean> {
    const line = await readLineText(rid);
    if (!line) return false;
    const m = relRe.exec(line.trim());
    if (!m) return false;
    const aggregate = m[9] !== undefined; // (relating, (list))
    const listStr = aggregate ? m[10] : m[7];
    const single = Number((aggregate ? m[9] : m[8]).slice(1));
    const listIds = listStr.split(",").map((s) => Number(s.trim().slice(1))).filter(Boolean);
    let wrote = false;
    for (const p of parts) {
      if (writtenRel.has(`${rid}:${p.n}`)) continue;
      const keep = listIds.filter((id) => (isProduct[id] ? productPart[id] === p.n : inPart(id, p.n)));
      if (!keep.length) continue;
      const extra: number[] = [];
      if (!inPart(single, p.n)) {
        if (isProduct[single] && productPart[single] !== p.n) continue;
        await closureIds(single, p, extra);
      }
      const rewritten = aggregate
        ? `#${m[1]}=${m[2]}('${m[3]}',${m[4]},${m[5]},${m[6]},${m[9]},(${keep.map((x) => "#" + x).join(",")}));`
        : `#${m[1]}=${m[2]}('${m[3]}',${m[4]},${m[5]},${m[6]},(${keep.map((x) => "#" + x).join(",")}),${m[8]});`;
      for (const id of extra) {
        const lb = await readLineBytes(id);
        if (!lb) continue;
        p.sink.write(lb); p.sink.write(NL);
        p.bytes += lb.length + 1;
      }
      const rb = latin1Bytes(rewritten);
      p.sink.write(rb); p.sink.write(NL);
      p.bytes += rb.length + 1;
      relCount[p.n - 1]++;
      writtenRel.add(`${rid}:${p.n}`);
      wrote = true;
    }
    return wrote;
  }
  // Progress through the relationship pass. This is the longest silent stretch
  // of a split on a large model (every relationship is rewritten per part), so
  // it reports its own phase instead of leaving the caller's row frozen at the
  // end of indexing.
  const totalRels = Math.max(1, plainRels.length + aggRels.length);
  let relsDone = 0;
  const relProgress = () => {
    relsDone++;
    if (relsDone % 250 === 0) {
      onProgress({ frac: Math.min(1, relsDone / totalRels), phase: "relationships" });
    }
  };
  for (const rid of plainRels) { await applyRel(rid); relProgress(); }
  for (let guard = 0; guard < 20; guard++) {
    let changed = false;
    for (const rid of aggRels) {
      if (await applyRel(rid)) changed = true;
      relProgress();
    }
    if (!changed) break;
  }
  onProgress({ frac: 1, phase: "relationships" });

  const endSec = latin1Bytes("ENDSEC;\nEND-ISO-10303-21;\n");
  for (const p of parts) {
    p.sink.write(endSec);
    p.bytes += endSec.length;
    const out = await p.sink.toBytes();
    onProgress({ frac: p.n / parts.length, phase: `part ${p.n}/${parts.length} ready` });
    yield { index: p.n, bytes: out, products: p.products.length, rels: relCount[p.n - 1] };
  }
}
