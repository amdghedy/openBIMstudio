import fs from "node:fs";
import { setAcadEngineForTests, parseWithAcadEngine } from "./src/modules/drawings/acad-engine";
const MB = (n: number) => (n / 1048576).toFixed(1);
const wasm = fs.readFileSync("public/cad-engine/obim-cad-engine.wasm");
await setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer);
const bytes = new Uint8Array(fs.readFileSync("/downloads/rcp-qsave-fixed.dxf"));
console.log("saved DXF bytes:", bytes.length, "=", MB(bytes.length), "MB");
const t = Date.now();
const acad = await parseWithAcadEngine(bytes, "rcp-qsave-fixed.dxf");
console.log("read ms:", Date.now() - t, "ok:", !!acad);
if (!acad) process.exit(1);
console.log("entities:", acad.doc.entities.length, "layers:", acad.doc.layers.length,
  "blocks:", Object.keys(acad.doc.blocks ?? {}).length, "layouts:", acad.doc.layouts?.length ?? 0);
console.log("sheet names:", (acad.doc.layouts ?? []).map((l) => l.name).join(" | "));
console.log("skipped:", JSON.stringify(acad.doc.skipped ?? {}).slice(0, 160));
console.log("rss:", MB(process.memoryUsage().rss), "MB");
