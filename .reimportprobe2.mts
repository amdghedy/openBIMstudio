import fs from "node:fs";
import { setAcadEngineForTests, parseWithAcadEngine } from "./src/modules/drawings/acad-engine";
const wasm = fs.readFileSync("public/cad-engine/obim-cad-engine.wasm");
await setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer);
for (const f of ["/downloads/rcp-qsave-fixed.dxf"]) {
  const bytes = new Uint8Array(fs.readFileSync(f));
  const acad = await parseWithAcadEngine(bytes, f.split("/").pop()!);
  console.log("file:", f, "bytes:", bytes.length);
  if (!acad) { console.log("no parse"); continue; }
  const anyA = acad as unknown as Record<string, unknown>;
  console.log("format:", anyA.format, "entityCount:", anyA.entityCount);
  console.log("summary:", String(anyA.summary).slice(0, 400));
  console.log("entities:", acad.doc.entities.length, "layouts:", acad.doc.layouts?.length ?? 0,
    "layout ents:", (acad.doc.layouts ?? []).map((l) => l.entities.length).join(","));
}
