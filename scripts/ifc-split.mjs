#!/usr/bin/env node
/**
 * Split a very large IFC (STEP) file into several self-contained IFC files that
 * the app can convert and link one by one.
 *
 *   node scripts/ifc-split.mjs <model.ifc> [outDir] [--part-mb 250]
 *
 * Why: web-ifc runs as 32-bit WASM (4 GB heap). A model with tens of millions of
 * entities (for example a 2 GB MEP export of faceted B-reps) cannot be opened in
 * one piece, in the browser or offline. Each output file holds a share of the
 * products plus everything they reference (placements, shape representations,
 * mapped sources, property sets, quantities), so geometry, names and properties
 * survive. Shared geometry used by products in several parts is copied into each
 * of them. All parts keep the original coordinates, so they line up when linked
 * origin to origin.
 *
 * Only .ifc input (extract an .ifczip first). Needs ~10 bytes of RAM per entity id
 * (about 420 MB for 42 million entities). Spatial/aggregate/property relationships
 * are rewritten per part; other relationship types are not carried over (reported).
 */
import { openSync, readSync, closeSync, statSync, mkdirSync, writeFileSync, writeSync, readFileSync, unlinkSync, createWriteStream, existsSync } from "fs";
import { basename, join, resolve } from "path";

const args = process.argv.slice(2);
const pm = args.indexOf("--part-mb");
const partMB = pm >= 0 ? Number(args.splice(pm, 2)[1]) : 250;
const [input, outArg] = args;
if (!input || input === "-h" || input === "--help") {
  console.log("usage: node scripts/ifc-split.mjs <model.ifc> [outDir] [--part-mb 250]");
  process.exit(input ? 0 : 2);
}
if (!existsSync(input)) { console.error(`File not found: ${input}`); process.exit(2); }
if (/\.ifczip$/i.test(input)) { console.error("Extract the .ifczip first (unzip), then pass the .ifc."); process.exit(2); }
const size = statSync(input).size;
if (size >= 2 ** 32) { console.error("File is over 4 GiB; this tool indexes with 32-bit offsets."); process.exit(2); }
const outDir = resolve(outArg ?? input.replace(/\.ifc$/i, "") + "_parts");
mkdirSync(outDir, { recursive: true });
const base = basename(input).replace(/\.ifc$/i, "");
const PART_BYTES = partMB * 1024 * 1024;

const fd = openSync(input, "r");
const log = (m) => process.stderr.write(m + "\n");

// ── Pass 1: index every entity (id -> byte offset, type), find products and relationships ──
const MAXID_GUESS = Math.ceil(size / 36) + 1000; // grown if exceeded
let offs = new Uint32Array(MAXID_GUESS);
let types = new Uint8Array(MAXID_GUESS);
const typeIdx = new Map([["", 0]]); const typeNames = [""];
const tid = (name) => { let i = typeIdx.get(name); if (i === undefined) { i = typeNames.length; if (i > 254) i = 254; else { typeIdx.set(name, i); typeNames.push(name); } } return i; };
const grow = (id) => {
  let n = offs.length; while (n <= id) n = Math.ceil(n * 1.5);
  const o2 = new Uint32Array(n); o2.set(offs); offs = o2;
  const t2 = new Uint8Array(n); t2.set(types); types = t2;
};
const SKIP = new Set(["IFCCARTESIANPOINT", "IFCPOLYLOOP", "IFCFACEOUTERBOUND", "IFCFACE", "IFCDIRECTION", "IFCPROPERTYSINGLEVALUE",
  "IFCQUANTITYLENGTH", "IFCQUANTITYAREA", "IFCQUANTITYVOLUME", "IFCQUANTITYWEIGHT", "IFCQUANTITYCOUNT", "IFCLOCALPLACEMENT", "IFCAXIS2PLACEMENT3D",
  "IFCCARTESIANTRANSFORMATIONOPERATOR3D", "IFCMAPPEDITEM", "IFCSHAPEREPRESENTATION", "IFCPRODUCTDEFINITIONSHAPE", "IFCPROPERTYSET",
  "IFCELEMENTQUANTITY", "IFCREPRESENTATIONMAP", "IFCSTYLEDITEM", "IFCFACETEDBREP", "IFCCLOSEDSHELL", "IFCCONNECTEDFACESET"]);
const products = []; // ids
const rels = [];     // ids of relationship lines we know how to rewrite
const skippedRelTypes = new Map();
const REL_OK = /^IFCREL(DEFINESBYPROPERTIES|CONTAINEDINSPATIALSTRUCTURE|AGGREGATES|DEFINESBYTYPE|ASSOCIATESMATERIAL)$/;
let PDS = -1, maxId = 0, entities = 0;
let headerEnd = 0; // byte offset of first entity line
const idxMeta = join(outDir, ".split-index.json"), idxBin = join(outDir, ".split-index.bin");
let resumed = false;
if (existsSync(idxMeta) && existsSync(idxBin)) {
  const meta = JSON.parse(readFileSync(idxMeta, "utf8"));
  if (meta.size === size && meta.version === 1) {
    const bin = readFileSync(idxBin);
    const n = meta.maxId + 1;
    offs = new Uint32Array(n); types = new Uint8Array(n);
    Buffer.from(offs.buffer).set(bin.subarray(0, n * 4)); types.set(bin.subarray(n * 4, n * 5));
    typeNames.length = 0; typeNames.push(...meta.typeNames);
    for (const x of meta.products) products.push(x); for (const x of meta.rels) rels.push(x); maxId = meta.maxId; entities = meta.entities; headerEnd = meta.headerEnd; PDS = meta.PDS;
    resumed = true; log("Reusing saved index " + idxMeta);
  }
}
if (!resumed) {
  const CH = 32 * 1024 * 1024; const buf = Buffer.allocUnsafe(CH);
  let pos = 0, carry = "", carryStart = 0;
  while (pos < size) {
    const n = readSync(fd, buf, 0, Math.min(CH, size - pos), pos);
    if (n <= 0) break;
    const text = carry + buf.latin1Slice(0, n);
    const baseOff = carryStart; // offset of text[0]
    let i = 0; const L = text.length; let lastNl = text.lastIndexOf("\n");
    if (pos + n < size && lastNl < 0) { carry = text; pos += n; continue; }
    const end = pos + n < size ? lastNl + 1 : L;
    while (i < end) {
      let j = text.indexOf("\n", i); if (j < 0 || j >= end) j = end;
      if (text.charCodeAt(i) === 35 /* # */) {
        const eq = text.indexOf("=", i + 1);
        const id = Number(text.slice(i + 1, eq));
        if (id >= offs.length) grow(id);
        const paren = text.indexOf("(", eq);
        const tname = text.slice(eq + 1, paren).trim();
        offs[id] = baseOff + i; const t = tid(tname); types[id] = t;
        if (id > maxId) maxId = id; entities++;
        if (!headerEnd) headerEnd = baseOff + i;
        if (tname === "IFCPRODUCTDEFINITIONSHAPE") PDS = t;
        else if (tname.startsWith("IFCREL")) {
          if (REL_OK.test(tname)) rels.push(id); else skippedRelTypes.set(tname, (skippedRelTypes.get(tname) ?? 0) + 1);
        } else if (PDS > 0 && !SKIP.has(tname) && j - i < 2000) {
          const line = text.slice(i, j); const re = /#(\d+)/g; let m;
          while ((m = re.exec(line))) { const r = Number(m[1]); if (r < id && types[r] === PDS) { products.push(id); break; } }
        }
      }
      i = j + 1;
    }
    carry = text.slice(end); carryStart = baseOff + end; pos += n;
    if (entities % 4_000_000 < 200_000) log(`  indexed ${(pos / 1048576).toFixed(0)} MB, ${entities} entities, ${products.length} products`);
  }
}
if (!resumed) {
  const n = maxId + 1; const bin = Buffer.concat([Buffer.from(offs.buffer, 0, n * 4), Buffer.from(types.buffer, 0, n)]);
  writeFileSync(idxBin, bin);
  writeFileSync(idxMeta, JSON.stringify({ version: 1, size, maxId, entities, headerEnd, PDS, typeNames, products, rels }));
}
log(`indexed ${entities} entities (max id ${maxId}), ${products.length} products, ${rels.length} relationships kept`);
if (!products.length) { console.error("No products with geometry found; nothing to split."); process.exit(1); }
if (skippedRelTypes.size) log("relationship types not carried over: " + [...skippedRelTypes].map(([k, v]) => `${k} x${v}`).join(", "));

// ── line access ──
const CACHE = 32 * 1024; const cache = Buffer.allocUnsafe(CACHE); let cacheBase = -1, cacheLen = 0;
function readLine(id) {
  const o = offs[id]; if (!o && id !== 0 && types[id] === 0) return null;
  for (let attempt = 0; ; attempt++) {
    if (cacheBase < 0 || o < cacheBase || o >= cacheBase + cacheLen) {
      cacheLen = readSync(fd, cache, 0, CACHE, o); cacheBase = o;
    }
    const rel = o - cacheBase;
    const semi = cache.indexOf(59 /* ; */, rel);
    if (semi >= 0 && semi < cacheLen) return cache.latin1Slice(rel, semi + 1);
    if (cacheBase + cacheLen >= size) return cache.latin1Slice(rel, cacheLen);
    // line longer than the remaining cache window: re-read starting at the line
    if (rel === 0 && cacheLen === CACHE) { // longer than the whole cache: read exactly
      let len = CACHE * 2; for (;;) { const b = Buffer.allocUnsafe(len); const n = readSync(fd, b, 0, len, o); const s = b.indexOf(59); if (s >= 0 && s < n) return b.latin1Slice(0, s + 1); if (n < len) return b.latin1Slice(0, n); len *= 2; }
    }
    cacheBase = -1;
  }
}

// ── product -> part assignment by closure size, then write each part ──
const stamp = new Uint16Array(maxId + 1); // first part (1-based) that received this entity
const productPart = new Uint16Array(maxId + 1);
const isProduct = new Uint8Array(maxId + 1); for (const p of products) isProduct[p] = 1;
const isRelType = (t) => typeNames[t].startsWith("IFCREL");
// Entities shared by several parts (spatial chain, units, contexts, type
// geometry) are copied into each part, so one part number per entity is not
// enough: membership beyond the first part is tracked sparsely.
const shared = new Map();
const inPart = (id, n) => stamp[id] === n || (shared.get(id)?.has(n) ?? false);
const markInPart = (id, n) => {
  if (stamp[id] === 0) stamp[id] = n;
  else if (stamp[id] !== n) { let s = shared.get(id); if (!s) { s = new Set(); shared.set(id, s); } s.add(n); }
};

const parts = []; // {file, stream, bytes, products:[ids]}
function newPart() {
  const n = parts.length + 1;
  const file = join(outDir, `${base}_part${String(n).padStart(2, "0")}.ifc`);
  const wfd = openSync(file, "w"); const stream = { write: (t) => writeSync(wfd, t), end: (t, cb) => { writeSync(wfd, t); closeSync(wfd); cb(); } };
  const hdr = headerText();
  stream.write(hdr);
  const p = { n, file, stream, bytes: hdr.length, products: [] }; parts.push(p); return p;
}
let _hdr = null;
function headerText() {
  if (_hdr) return _hdr;
  const b = Buffer.allocUnsafe(Math.min(headerEnd, 1 << 20)); readSync(fd, b, 0, b.length, 0);
  _hdr = b.latin1Slice(0, b.length).replace(/FILE_NAME\('[^']*'/, `FILE_NAME('${base}_part'`); return _hdr;
}
function closureInto(root, part, out) {
  const stack = [root]; let added = 0;
  while (stack.length) {
    const id = stack.pop();
    if (inPart(id, part.n)) continue;
    if (id !== root && (isProduct[id] || isRelType(types[id]))) continue;
    const line = readLine(id); if (line == null) continue;
    markInPart(id, part.n); out.push(line); added += line.length + 1;
    const re = /#(\d+)/g; let m; re.lastIndex = line.indexOf("=") + 1;
    while ((m = re.exec(line))) { const r = Number(m[1]); if (r !== id && !inPart(r, part.n) && types[r] !== 0) stack.push(r); }
  }
  return added;
}
function flush(part, lines) { if (lines.length) part.stream.write(lines.join("\n") + "\n"); lines.length = 0; }

log(`splitting into parts of about ${partMB} MB ...`);
let part = newPart(); let buffer = [];
for (let k = 0; k < products.length; k++) {
  const pid = products[k];
  if (part.bytes > PART_BYTES) { flush(part, buffer); part = newPart(); }
  productPart[pid] = part.n; part.products.push(pid);
  part.bytes += closureInto(pid, part, buffer);
  if (buffer.length > 20000) flush(part, buffer);
  if (k % 10000 === 0) log(`  products ${k}/${products.length}, part ${part.n}`);
}
flush(part, buffer);

// ── relationships, filtered to each part's products / psets ──
const relRe = /^#(\d+)=(IFC[A-Z]+)\('([^']*)',(#\d+),([^,]*),([^,]*),(?:\(([^)]*)\),(#\d+)|(#\d+),\(([^)]*)\))\);$/;
const relCount = new Array(parts.length).fill(0);
const writtenRel = new Set();
// Non-aggregate rels first: they pull their relating side (storey, type, pset)
// into each part. Aggregates come after and iterate to a fixpoint, because an
// aggregate's members (site, building, storey) are only present in a part once
// a deeper rel has pulled them in.
const aggRels = [], plainRels = [];
for (const rid of rels) (typeNames[types[rid]] === "IFCRELAGGREGATES" ? aggRels : plainRels).push(rid);
function applyRel(rid) {
  const line = readLine(rid); if (!line) return false;
  const m = relRe.exec(line.trim()); if (!m) return false;
  const aggregate = m[9] !== undefined; // (relating, (list))
  const listStr = aggregate ? m[10] : m[7]; const single = Number((aggregate ? m[9] : m[8]).slice(1));
  const listIds = listStr.split(",").map((s) => Number(s.trim().slice(1))).filter(Boolean);
  let wrote = false;
  for (const p of parts) {
    if (writtenRel.has(rid + ":" + p.n)) continue;
    // keep list members that live in this part (products of this part, or any entity already written into it)
    const keep = listIds.filter((id) => (isProduct[id] ? productPart[id] === p.n : inPart(id, p.n)));
    if (!keep.length) continue;
    // the single side must exist in the part: write its closure when missing (property sets live outside the closure)
    const extra = [];
    if (!inPart(single, p.n)) { if (isProduct[single] && productPart[single] !== p.n) continue; closureInto(single, p, extra); }
    const rewritten = aggregate
      ? `#${m[1]}=${m[2]}('${m[3]}',${m[4]},${m[5]},${m[6]},${m[9]},(${keep.map((x) => "#" + x).join(",")}));`
      : `#${m[1]}=${m[2]}('${m[3]}',${m[4]},${m[5]},${m[6]},(${keep.map((x) => "#" + x).join(",")}),${m[8]});`;
    extra.push(rewritten);
    p.stream.write(extra.join("\n") + "\n"); p.bytes += extra.reduce((s, l) => s + l.length + 1, 0);
    relCount[p.n - 1]++; writtenRel.add(rid + ":" + p.n); wrote = true;
  }
  return wrote;
}
for (const rid of plainRels) applyRel(rid);
for (let guard = 0; guard < 20; guard++) {
  let changed = false;
  for (const rid of aggRels) if (applyRel(rid)) changed = true;
  if (!changed) break;
}

await Promise.all(parts.map((p) => new Promise((res) => { p.stream.end("ENDSEC;\nEND-ISO-10303-21;\n", res); })));
closeSync(fd);
try { unlinkSync(idxMeta); unlinkSync(idxBin); } catch {}
log(`\nWrote ${parts.length} parts to ${outDir}`);
for (const p of parts) log(`  ${basename(p.file)}  ${(p.bytes / 1048576).toFixed(0)} MB  ${p.products.length} products  ${relCount[p.n - 1]} relationships`);
log("Next: convert each part (node scripts/ifc-to-frag.mjs <part.ifc>) or link the parts in the app (Insert -> Link IFC).");
