import fs from "node:fs";
import { setAcadEngineForTests, parseWithAcadEngine } from "./src/modules/drawings/acad-engine";
import { writeDxf, writeDxfBlob, writeDxfToSink } from "./src/modules/drawings/dxf-writer";
const MB = (n: number) => (n / 1048576).toFixed(1);
const mem = (l: string) => { const m = process.memoryUsage(); console.log(`${l}: rss=${MB(m.rss)}MB heapUsed=${MB(m.heapUsed)}MB`); };
let peak = 0;
const sample = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 40);
const wasm = fs.readFileSync("public/cad-engine/obim-cad-engine.wasm");
await setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer);
const bytes = new Uint8Array(fs.readFileSync("/downloads/rcp_mezz-e502861a.dwg"));
const acad = await parseWithAcadEngine(bytes, "rcp_mezz-e502861a.dwg");
const doc = acad!.doc;
mem("after parse");
const mode = process.argv[2] || "blob";
let t = Date.now();
if (mode === "string") {
  const text = writeDxf(doc);
  console.log("string path: chars", text.length, "ms", Date.now() - t);
  mem("after writeDxf");
  t = Date.now();
  const blob = new Blob([text], { type: "application/dxf" });
  console.log("blob from one string:", blob.size, "bytes, ms", Date.now() - t);
  mem("after blob");
} else {
  const blob = writeDxfBlob(doc, {}, 8 * 1024 * 1024);
  console.log("blob path: bytes", blob.size, "ms", Date.now() - t);
  mem("after writeDxfBlob");
  t = Date.now();
  const buf = await blob.arrayBuffer();
  console.log("flatten:", buf.byteLength, "bytes, ms", Date.now() - t);
  mem("after flatten");
  let pieces = 0;
  writeDxfToSink(doc, {}, () => { pieces++; });
  console.log("sink pieces:", pieces);
}
clearInterval(sample);
console.log("PEAK rss", MB(peak), "MB");
