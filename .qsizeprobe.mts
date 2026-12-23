import fs from "node:fs";
import { setAcadEngineForTests, parseWithAcadEngine } from "./src/modules/drawings/acad-engine";
import { writeDxf } from "./src/modules/drawings/dxf-writer";

const MB = (n: number) => (n / 1048576).toFixed(1);
const mem = (label: string) => {
  const m = process.memoryUsage();
  console.log(`${label}: rss=${MB(m.rss)}MB heapUsed=${MB(m.heapUsed)}MB heapTotal=${MB(m.heapTotal)}MB`);
};

const wasm = fs.readFileSync("public/cad-engine/obim-cad-engine.wasm");
const ready = await setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer);
console.log("engine ready:", ready);
const bytes = new Uint8Array(fs.readFileSync("/downloads/rcp_mezz-e502861a.dwg"));
console.log("file bytes:", bytes.length);
mem("before parse");
let t = Date.now();
const acad = await parseWithAcadEngine(bytes, "rcp_mezz-e502861a.dwg");
console.log("parse ms:", Date.now() - t, "ok:", !!acad);
if (!acad) { console.log("no parse"); process.exit(1); }
const doc = acad.doc;
console.log("entities:", doc.entities.length, "layers:", doc.layers.length,
  "blocks:", Object.keys(doc.blocks ?? {}).length, "layouts:", doc.layouts?.length ?? 0,
  "skipped:", JSON.stringify(doc.skipped ?? {}).slice(0, 200));
mem("after parse");
t = Date.now();
const text = writeDxf(doc);
console.log("writeDxf ms:", Date.now() - t, "chars:", text.length, "=", MB(text.length), "MB (utf8 approx)");
mem("after write");
t = Date.now();
const blob = new Blob([text], { type: "application/dxf" });
console.log("blob ms:", Date.now() - t, "size:", blob.size, "=", MB(blob.size), "MB");
mem("after blob");
t = Date.now();
const buf = await blob.arrayBuffer();
console.log("flatten ms:", Date.now() - t, "bytes:", buf.byteLength);
mem("after flatten");
