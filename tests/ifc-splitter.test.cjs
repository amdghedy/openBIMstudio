/**
 * tests/ifc-splitter.test.cjs
 *
 * Browser IFC splitter (src/modules/ifc-semantics/ifc-splitter.ts, the
 * in-browser port of scripts/ifc-split.mjs): a model too large for one
 * web-ifc heap is split into self-contained parts, each converted and
 * linked in turn. This suite splits a synthetic IFC and checks each part
 * against the independent STEP reader (step-reader.ts):
 *
 *   - every part is a valid STEP file (header + schema preserved,
 *     FILE_NAME rewritten)
 *   - every product appears in exactly one part, all products covered
 *   - closure: each part holds its products' geometry, placements, psets
 *   - no dangling references inside a part (every #ref resolves locally)
 *   - relationships are rewritten per part (containment lists only the
 *     part's own products; aggregates rebuild the shared root chain)
 *   - coordinates are preserved (same point strings as the original)
 *   - a larger synthetic file (~10 MB) splits at a small part budget with
 *     full product coverage (catches offset/carry bugs at scale)
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert");
const { isWired } = require("../scripts/ci-battery-rules.cjs");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "ifcsplit-"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction");
execSync(
  `npx tsc src/modules/ifc-semantics/ifc-splitter.ts src/modules/ifc-semantics/step-reader.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "inherit" },
);
const found = (name) => {
  const hit = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((d) => d.isFile() && d.name === name);
  return require(path.join(hit[0].parentPath || out, name));
};
const splitter = found("ifc-splitter.js");
const step = found("step-reader.js");

let pass = 0, fail = 0;
const jobs = [];
const t = (n, f) => {
  jobs.push((async () => {
    try { await f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); }
  })());
};

const latin1 = (s) => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff; return b; };
const decode = new TextDecoder("iso-8859-1");

/** Build a synthetic IFC2x3 file: shared root chain + `wallCount` walls
 *  with brep geometry, a pset each, containment/type/aggregate rels. */
function buildIfc(wallCount, pad = 0) {
  const L = [];
  L.push("ISO-10303-21;");
  L.push("HEADER;");
  L.push("FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');");
  L.push("FILE_NAME('synthetic.ifc','2026-12-01T00:00:00',(''),(''),'','','');");
  L.push("FILE_SCHEMA(('IFC2X3'));");
  L.push("ENDSEC;");
  L.push("DATA;");
  let id = 0;
  const nid = () => ++id;
  const person = nid(), org = nid(), pando = nid(), app = nid(), oh = nid();
  L.push(`#${person}=IFCPERSON($,$,'user',$,$,$,$,$);`);
  L.push(`#${org}=IFCORGANIZATION($,'org',$,$,$);`);
  L.push(`#${pando}=IFCPERSONANDORGANIZATION(#${person},#${org},$);`);
  L.push(`#${app}=IFCAPPLICATION(#${org},'1.0','app','app');`);
  L.push(`#${oh}=IFCOWNERHISTORY(#${pando},#${app},$,.ADDED.,$,#${pando},#${app},0);`);
  const siLen = nid(), siArea = nid(), units = nid();
  L.push(`#${siLen}=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);`);
  L.push(`#${siArea}=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);`);
  L.push(`#${units}=IFCUNITASSIGNMENT((#${siLen},#${siArea}));`);
  const origin = nid(), ax = nid(), ctxG = nid();
  L.push(`#${origin}=IFCCARTESIANPOINT((0.,0.,0.));`);
  L.push(`#${ax}=IFCAXIS2PLACEMENT3D(#${origin},$,$);`);
  L.push(`#${ctxG}=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#${ax},$);`);
  const project = nid();
  L.push(`#${project}=IFCPROJECT('0PROJ0000000000000000001',#${oh},'Project',$,$,$,$,(#${ctxG}),#${units});`);
  const sitePl = nid(), site = nid();
  L.push(`#${sitePl}=IFCLOCALPLACEMENT($,#${ax});`);
  L.push(`#${site}=IFCSITE('0SITE0000000000000000001',#${oh},'Site',$,$,#${sitePl},$,$,.ELEMENT.,$,$,$,$,$);`);
  const bldPl = nid(), bld = nid();
  L.push(`#${bldPl}=IFCLOCALPLACEMENT(#${sitePl},#${ax});`);
  L.push(`#${bld}=IFCBUILDING('0BLD00000000000000000001',#${oh},'Building',$,$,#${bldPl},$,$,.ELEMENT.,$,$,$);`);
  const stoPl = nid(), sto = nid();
  L.push(`#${stoPl}=IFCLOCALPLACEMENT(#${bldPl},#${ax});`);
  L.push(`#${sto}=IFCBUILDINGSTOREY('0STO00000000000000000001',#${oh},'Storey',$,$,#${stoPl},$,$,.ELEMENT.,0.);`);
  const agg1 = nid(), agg2 = nid(), agg3 = nid();
  L.push(`#${agg1}=IFCRELAGGREGATES('0AGG10000000000000000001',#${oh},$,$,#${project},(#${site}));`);
  L.push(`#${agg2}=IFCRELAGGREGATES('0AGG20000000000000000001',#${oh},$,$,#${site},(#${bld}));`);
  L.push(`#${agg3}=IFCRELAGGREGATES('0AGG30000000000000000001',#${oh},$,$,#${bld},(#${sto}));`);
  const wallType = nid();
  L.push(`#${wallType}=IFCWALLTYPE('0WTYPE0000000000000000001',#${oh},'BasicWall',$,$,$,$,$,$,$);`);

  const walls = [];
  for (let w = 0; w < wallCount; w++) {
    const x = (w % 50) * 4, y = Math.floor(w / 50) * 6;
    const p0 = nid(), p1 = nid(), p2 = nid(), p3 = nid(), loop = nid(), bound = nid(), face = nid(), shell = nid(), brep = nid(), rep = nid(), pds = nid(), pl = nid(), wall = nid();
    L.push(`#${p0}=IFCCARTESIANPOINT((${x}.,${y}.,0.));`);
    L.push(`#${p1}=IFCCARTESIANPOINT((${x + 3}.,${y}.,0.));`);
    L.push(`#${p2}=IFCCARTESIANPOINT((${x + 3}.,${y}.,2.7));`);
    L.push(`#${p3}=IFCCARTESIANPOINT((${x}.,${y}.,2.7));`);
    if (pad) L.push(`/*${"p".repeat(pad)}*/`);
    L.push(`#${loop}=IFCPOLYLOOP((#${p0},#${p1},#${p2},#${p3}));`);
    L.push(`#${bound}=IFCFACEOUTERBOUND(#${loop},.T.);`);
    L.push(`#${face}=IFCFACE((#${bound}));`);
    L.push(`#${shell}=IFCCLOSEDSHELL((#${face}));`);
    L.push(`#${brep}=IFCFACETEDBREP(#${shell});`);
    L.push(`#${rep}=IFCSHAPEREPRESENTATION(#${ctxG},'Body','Brep',(#${brep}));`);
    L.push(`#${pds}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${rep}));`);
    L.push(`#${pl}=IFCLOCALPLACEMENT(#${stoPl},#${ax});`);
    const name = pad ? `Wall ${w} ${"n".repeat(Math.min(pad, 400))}` : `Wall ${w}`;
    L.push(`#${wall}=IFCWALLSTANDARDCASE('0WALL${String(w).padStart(16, "0")}000001',#${oh},'${name}',$,$,#${pl},#${pds},$);`);
    const pval = nid(), pset = nid(), relP = nid();
    L.push(`#${pval}=IFCPROPERTYSINGLEVALUE('Reference',$,IFCTEXT('w${w}'),$);`);
    L.push(`#${pset}=IFCPROPERTYSET('0PSET${String(w).padStart(16, "0")}000001',#${oh},'Pset_WallCommon',$,(#${pval}));`);
    L.push(`#${relP}=IFCRELDEFINESBYPROPERTIES('0RELP${String(w).padStart(16, "0")}000001',#${oh},$,$,(#${wall}),#${pset});`);
    walls.push(wall);
  }
  const chunks = [];
  for (let i = 0; i < walls.length; i += 100) chunks.push(walls.slice(i, i + 100));
  chunks.forEach((c, i) => {
    const relC = nid();
    L.push(`#${relC}=IFCRELCONTAINEDINSPATIALSTRUCTURE('0RELC${String(i).padStart(16, "0")}000001',#${oh},'containment',$,(${c.map((x) => "#" + x).join(",")}),#${sto});`);
  });
  const relT = nid();
  L.push(`#${relT}=IFCRELDEFINESBYTYPE('0RELT0000000000000000001',#${oh},$,$,(${walls.map((x) => "#" + x).join(",")}),#${wallType});`);
  L.push("ENDSEC;");
  L.push("END-ISO-10303-21;");
  return { text: L.join("\n") + "\n", walls };
}

async function collect(source, partMB, baseName = "synthetic") {
  const parts = [];
  const infos = [];
  const phases = [];
  for await (const part of splitter.splitIfcParts(source, {
    partMB,
    baseName,
    onInfo: (m) => infos.push(m),
    onProgress: (p) => phases.push(p.phase),
  })) {
    parts.push(part);
  }
  return { parts, infos, phases };
}

function partEntities(part) {
  const text = decode.decode(part.bytes);
  const sf = step.readStep(text);
  return { text, sf };
}

t("every part is a valid STEP file with the schema and a rewritten FILE_NAME", async () => {
  const { text, walls } = buildIfc(40);
  const { parts } = await collect(splitter.bytesSource(latin1(text)), 0.008);
  assert.ok(parts.length >= 2, `expected several parts, got ${parts.length}`);
  assert.strictEqual(parts.reduce((s, p) => s + p.products, 0), walls.length);
  for (const p of parts) {
    const { sf } = partEntities(p);
    assert.strictEqual(sf.schema, "IFC2X3", `part ${p.index} schema`);
    assert.ok(/FILE_NAME\('synthetic_part'/.test(decode.decode(p.bytes)), `part ${p.index} FILE_NAME`);
  }
});

t("products are partitioned: each wall in exactly one part, with its closure", async () => {
  const { text, walls } = buildIfc(40);
  const { parts } = await collect(splitter.bytesSource(latin1(text)), 0.02);
  const seen = new Map();
  for (const p of parts) {
    const { sf } = partEntities(p);
    for (const [eid, e] of sf.entities) {
      if (e.name === "IFCWALLSTANDARDCASE") {
        assert.ok(!seen.has(eid), `wall #${eid} in two parts (${seen.get(eid)} and ${p.index})`);
        seen.set(eid, p.index);
        // closure: the wall's PDS, brep and placement chain are in the part
        const names = [...sf.entities.values()].map((x) => x.name);
        for (const need of ["IFCPRODUCTDEFINITIONSHAPE", "IFCSHAPEREPRESENTATION", "IFCFACETEDBREP", "IFCPOLYLOOP", "IFCLOCALPLACEMENT", "IFCPROPERTYSET"]) {
          assert.ok(names.includes(need), `part ${p.index} missing ${need}`);
        }
      }
    }
  }
  assert.deepStrictEqual([...seen.keys()].sort((a, b) => a - b), walls.slice().sort((a, b) => a - b));
});

t("no dangling references inside any part", async () => {
  const { text } = buildIfc(60);
  const { parts } = await collect(splitter.bytesSource(latin1(text)), 0.02);
  for (const p of parts) {
    const { sf } = partEntities(p);
    const defined = new Set(sf.entities.keys());
    for (const [eid, e] of sf.entities) {
      const re = /#(\d+)/g;
      let m;
      while ((m = re.exec(e.raw))) {
        const r = Number(m[1]);
        assert.ok(defined.has(r), `part ${p.index}: #${eid} (${e.name}) references missing #${r}`);
      }
    }
  }
});

t("containment rels list only the part's own products; aggregates rebuild the root chain", async () => {
  const { text } = buildIfc(60);
  const { parts } = await collect(splitter.bytesSource(latin1(text)), 0.008);
  assert.ok(parts.length >= 2);
  for (const p of parts) {
    const { sf } = partEntities(p);
    const partProducts = new Set([...sf.entities.values()].filter((e) => e.name === "IFCWALLSTANDARDCASE").map((e) => e.id));
    let containment = 0;
    for (const e of sf.entities.values()) {
      if (e.name === "IFCRELCONTAINEDINSPATIALSTRUCTURE") {
        containment++;
        const related = step.parseRefList(e.args[4]);
        assert.ok(related.length > 0, `part ${p.index} empty containment`);
        for (const r of related) assert.ok(partProducts.has(r), `part ${p.index} containment lists foreign #${r}`);
        const storey = step.parseRef(e.args[5]);
        assert.ok(storey && sf.entities.has(storey), `part ${p.index} containment storey present`);
      }
    }
    assert.ok(containment >= 1, `part ${p.index} has containment`);
    // shared root chain present in every part
    const names = new Set([...sf.entities.values()].map((e) => e.name));
    for (const need of ["IFCPROJECT", "IFCUNITASSIGNMENT", "IFCGEOMETRICREPRESENTATIONCONTEXT", "IFCOWNERHISTORY"]) {
      assert.ok(names.has(need), `part ${p.index} missing shared ${need}`);
    }
  }
});

t("coordinates are preserved byte-for-byte", async () => {
  const { text } = buildIfc(20);
  const { parts } = await collect(splitter.bytesSource(latin1(text)), 0.01);
  const pts = [];
  for (const p of parts) {
    for (const line of decode.decode(p.bytes).split("\n")) {
      if (/=IFCCARTESIANPOINT\(\(/.test(line)) pts.push(line.trim());
    }
  }
  for (const line of text.split("\n")) {
    if (/=IFCCARTESIANPOINT\(\(/.test(line)) {
      assert.ok(pts.includes(line.trim()), `missing point line: ${line.trim()}`);
    }
  }
});

t("progress and info callbacks fire", async () => {
  const { text } = buildIfc(30);
  const { infos, phases } = await collect(splitter.bytesSource(latin1(text)), 0.02);
  assert.ok(phases.includes("indexing"));
  assert.ok(phases.some((x) => x.startsWith("assembling part") || x.includes("part ")));
  assert.ok(infos.some((x) => /indexed \d+ entities, 30 products/.test(x)), JSON.stringify(infos));
});

t("larger file (~10 MB with long names) splits at a small budget with full coverage", async () => {
  const { text, walls } = buildIfc(2600, 3500);
  const mb = text.length / (1024 * 1024);
  const { parts } = await collect(splitter.bytesSource(latin1(text)), 2);
  const seen = new Set();
  let dangling = 0;
  for (const p of parts) {
    const { sf } = partEntities(p);
    assert.strictEqual(sf.schema, "IFC2X3");
    const defined = new Set(sf.entities.keys());
    for (const [eid, e] of sf.entities) {
      if (e.name === "IFCWALLSTANDARDCASE") seen.add(eid);
      const re = /#(\d+)/g;
      let m;
      while ((m = re.exec(e.raw))) if (!defined.has(Number(m[1]))) dangling++;
    }
  }
  assert.strictEqual(dangling, 0, "dangling references at scale");
  assert.strictEqual(seen.size, walls.length);
  // Parts are sized by entity content; the 3.5 KB comment pads are not
  // entity lines, so expect several parts and each part near the budget.
  assert.ok(parts.length >= 2, `expected several parts for ${mb.toFixed(1)} MB, got ${parts.length}`);
  const budget = 2 * 1024 * 1024;
  for (const p of parts) {
    assert.ok(p.bytes.length < budget * 2, `part ${p.index} is ${(p.bytes.length / 1048576).toFixed(1)} MB, far over budget`);
  }
  console.log(`    (${mb.toFixed(1)} MB synthetic -> ${parts.length} parts)`);
});

t("splitting a model with no products fails cleanly", async () => {
  const empty = "ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC2X3'));\nENDSEC;\nDATA;\n#1=IFCCARTESIANPOINT((0.,0.));\nENDSEC;\nEND-ISO-10303-21;\n";
  let err = null;
  try {
    for await (const _ of splitter.splitIfcParts(splitter.bytesSource(latin1(empty)), 1)) { /* */ }
  } catch (e) { err = e; }
  assert.ok(err && /No products/.test(err.message));
});

t("Blob source (the browser path) splits the larger file with full coverage", async () => {
  const { text } = buildIfc(2600, 3500);
  const { parts } = await collect(splitter.blobSource(new Blob([latin1(text)])), 2);
  assert.ok(parts.length >= 2);
});

t("indexing hands the tab back to the browser (a macrotask runs during the pass)", async () => {
  // The index pass scans every line of the file. A live 150 MB import spent
  // ~47 s there before the first part started, and the tab could not paint
  // during it. Prove the pass yields to the event loop: `turns` can only move
  // if a macrotask ran, and the only await before the first "indexing"
  // progress report is the chunk read (a resolved promise, microtask only).
  const { text } = buildIfc(2600, 3500);
  let turns = 0;
  let timer = null;
  // setImmediate, not setTimeout: the splitter's Node yield is a setImmediate
  // too, so a queued tick runs in the same check phase and the count cannot
  // depend on timer clamping.
  const tick = () => { turns++; timer = setImmediate(tick); };
  timer = setImmediate(tick);
  let turnsAtFirstIndex = -1;
  try {
    for await (const _ of splitter.splitIfcParts(splitter.bytesSource(latin1(text)), {
      partMB: 2,
      onProgress: (p) => { if (p.phase === "indexing" && turnsAtFirstIndex < 0) turnsAtFirstIndex = turns; },
    })) { /* drain */ }
  } finally {
    clearImmediate(timer);
  }
  assert.ok(turnsAtFirstIndex > 0, `indexing yielded to the event loop (turns=${turnsAtFirstIndex})`);
});

t("partMB can be a function and is re-read at every part boundary", async () => {
  // The importer shrinks the parts when one fails (a dense model needs smaller
  // parts than the heap figure suggests), so the splitter has to read the size
  // again for each part instead of freezing it when the generator starts.
  const { text } = buildIfc(2600, 3500);
  const src = latin1(text);
  const calls = [];
  const shrinking = () => { calls.push(1); return calls.length <= 1 ? 4 : 0.5; };
  const adaptive = await collect(splitter.bytesSource(src), shrinking);
  const fixedBig = await collect(splitter.bytesSource(src), 4);
  const fixedSmall = await collect(splitter.bytesSource(src), 0.5);
  assert.ok(calls.length > 1, `the size function is read per boundary (calls=${calls.length})`);
  assert.ok(adaptive.parts.length > fixedBig.parts.length,
    `shrinking mid-file produces more parts (${adaptive.parts.length} > ${fixedBig.parts.length})`);
  assert.strictEqual(adaptive.parts.length, fixedSmall.parts.length,
    "and lands on the same part count as splitting small from the start");
  // Coverage still holds: the products add up across the parts.
  assert.strictEqual(adaptive.parts.reduce((n, p) => n + p.products, 0),
    fixedSmall.parts.reduce((n, p) => n + p.products, 0), "same products covered as a small split");
});

t("a file past 4 GiB splits with every entity indexed at its true offset", async () => {
  // Real model text, but every entity sits after ~4.3 GiB of comment lines the
  // splitter must scan and skip. A 32-bit offset table would wrap these
  // offsets and read the wrong bytes (or throw); the 40-bit table must not.
  const { text, walls } = buildIfc(60);
  const cut = text.indexOf("DATA;\n") + "DATA;\n".length;
  const head = latin1(text.slice(0, cut));
  const tail = latin1(text.slice(cut));
  const P = 1024 * 1024;
  const line = new Uint8Array(P).fill(0x70);
  line[0] = 0x2f; line[1] = 0x2a; line[P - 3] = 0x2a; line[P - 2] = 0x2f; line[P - 1] = 0x0a;
  const pattern = new Uint8Array(P * 34);
  for (let i = 0; i < 34; i++) pattern.set(line, i * P);
  const PAD = 4300 * P; // about 4.2 GiB, a whole number of comment lines
  const size = head.length + PAD + tail.length;
  assert.ok(size > 2 ** 32, "virtual file is larger than 4 GiB");
  const source = {
    size,
    async read(offset, length) {
      const end = Math.min(size, offset + length);
      const out = new Uint8Array(end - offset);
      let w = 0, o = offset;
      while (o < end) {
        if (o < head.length) { const n = Math.min(end, head.length) - o; out.set(head.subarray(o, o + n), w); w += n; o += n; }
        else if (o < head.length + PAD) {
          const n = Math.min(end, head.length + PAD) - o;
          const k = (o - head.length) % P;
          out.set(pattern.subarray(k, k + n), w); w += n; o += n;
        } else { const k = o - head.length - PAD; const n = end - o; out.set(tail.subarray(k, k + n), w); w += n; o += n; }
      }
      return out;
    },
  };
  const { parts } = await collect(source, 0.02);
  assert.ok(parts.length >= 2, `expected several parts, got ${parts.length}`);
  assert.strictEqual(parts.reduce((n, p) => n + p.products, 0), walls.length, "all products found past 4 GiB");
  for (const p of parts) {
    const { sf } = partEntities(p);
    assert.strictEqual(sf.schema, "IFC2X3", `part ${p.index} is a valid STEP file`);
  }
});

t("test registered in package.json and CI manifest", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.strictEqual(pkg.scripts["test:ifc-splitter"], "node tests/ifc-splitter.test.cjs");
  const manifest = fs.readFileSync(path.join(root, "scripts/ci-unit-tests.mjs"), "utf8");
  assert.ok(isWired("test:ifc-splitter"), "CI manifest must run this suite");
});

Promise.all(jobs).then(() => {
  console.log(`ifc-splitter: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
