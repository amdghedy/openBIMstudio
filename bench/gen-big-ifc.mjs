// Generate a >2 GiB IFC by padding a valid corpus fixture with large property sets.
// Never committed (bench/). Usage: node bench/gen-big-ifc.mjs <target-bytes> <out.ifc>
import fs from "node:fs";
const target = Number(process.argv[2] || 2.2e9);
const out = process.argv[3] || "/tmp/big.ifc";
const src = fs.readFileSync("tests/fixtures/ifc-corpus/arch-2x3.ifc", "utf8");
const iData = src.indexOf("DATA;") + "DATA;".length;
const header = src.slice(0, iData);
const body = src.slice(iData, src.indexOf("ENDSEC;", iData));
const lines = body.split("\n").filter((l) => l.startsWith("#"));
let maxId = 0;
let host = null;
for (const l of lines) {
  const m = /^#(\d+)/.exec(l);
  if (m) maxId = Math.max(maxId, Number(m[1]));
  if (!host && /^#\d+=IFC(WALL|SLAB|BUILDINGELEMENTPROXY|COLUMN|BEAM|DOOR|WINDOW)/.test(l)) host = Number(m[1]);
}
if (!host) host = maxId;
const guid = (n) => "3" + n.toString(36).toUpperCase().padStart(21, "0").slice(-21);
const VALUE_BYTES = 8192, VALUES = 32;
const payload = "P".repeat(VALUE_BYTES);
const fd = fs.openSync(out, "w");
let written = 0;
const w = (s) => { fs.writeSync(fd, s); written += Buffer.byteLength(s); };
w(header + "\n");
w(lines.join("\n") + "\n");
let next = maxId + 1, n = 0;
const CH = 8 * 1024 * 1024;
let buf = [];
let bufLen = 0;
const push = (s) => { buf.push(s); bufLen += s.length; if (bufLen >= CH) { fs.writeSync(fd, buf.join("")); written += Buffer.byteLength(buf.join("")); buf = []; bufLen = 0; } };
while (written + bufLen < target) {
  n += 1;
  const pset = next++;
  const ids = [];
  for (let i = 0; i < VALUES; i++) {
    const id = next++;
    ids.push(id);
    push(`#${id}=IFCPROPERTYSINGLEVALUE('P${n}_${i}',$,IFCTEXT('${payload}'),$);\n`);
  }
  push(`#${pset}=IFCPROPERTYSET('${guid(n)}',#5,'Pad${n}',$,(${ids.map((i) => "#" + i).join(",")}));\n`);
  const rel = next++;
  push(`#${rel}=IFCRELDEFINESBYPROPERTIES('${guid(n + 1e6)}',#5,$,$,$,(#${host}),#${pset});\n`);
  if (n % 500 === 0) process.stderr.write(`  ${(written + bufLen) / 1e9} GB, ${n} property sets\n`);
}
fs.writeSync(fd, buf.join(""));
written += Buffer.byteLength(buf.join(""));
fs.writeSync(fd, "\nENDSEC;\nEND-ISO-10303-21;\n");
fs.closeSync(fd);
console.log(`wrote ${out}: ${(written / 1e9).toFixed(3)} GB, ${n} property sets, ${next - maxId - 1} entities added, host #${host}`);
