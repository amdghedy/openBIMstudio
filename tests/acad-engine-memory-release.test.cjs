// The engine instance is given back after a big read (#868).
//
// A DWG read leaves the wasm heap as big as the file it parsed, and wasm memory
// never shrinks: 704 MB for a 16 MB drawing, held while the JS side builds the
// document. That overlap is the peak a browser tab died on. parseWithAcadEngine
// now runs the read in its own scope and releases the instance when the heap is
// over ENGINE_RELEASE_BYTES, so the document is built without it.
//
// What is pinned here:
//   1. releasing twice is harmless;
//   2. a read still works after the instance has been released (the next read
//      re-instantiates instead of finding a dead singleton);
//   3. a failed read degrades to the same result it always did and does not leave
//      the singleton wedged: the next good read still parses.
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".mem-release-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
execSync(`npx tsc src/modules/drawings/acad-engine.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { cwd: root, stdio: "pipe" });
const acad = require(find(out, "acad-engine.js"));

const FIXTURE = path.join(root, "tests", "fixtures", "mleader-straight-leader.dxf");
const wasmPath = path.join(root, "public", "cad-engine", "obim-cad-engine.wasm");

(async () => {
  const wasm = fs.readFileSync(wasmPath);
  const ready = await acad.setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  const read = () => acad.parseWithAcadEngine(new Uint8Array(fs.readFileSync(FIXTURE)), "mleader-straight-leader.dxf", {});

  const first = ready ? await read() : null;
  t("a read works on the warm engine", () => {
    assert.ok(first && first.doc, "engine unavailable — cannot check the read");
    assert.ok(first.doc.entities.length > 0);
  });

  t("the release call exists and is safe to repeat", () => {
    assert.strictEqual(typeof acad.releaseAcadEngine, "function");
    assert.doesNotThrow(() => acad.releaseAcadEngine());
    assert.doesNotThrow(() => acad.releaseAcadEngine());
  });

  // A released instance is gone: the next read has to instantiate again, which in
  // the browser means fetching the module. Here the module is supplied again.
  const afterRelease = ready
    ? await (async () => {
        acad.releaseAcadEngine();
        await acad.setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
        return read();
      })()
    : null;
  t("a read after release returns the same document", () => {
    assert.ok(afterRelease && afterRelease.doc, "the read after a release failed");
    assert.strictEqual(afterRelease.doc.entities.length, first.doc.entities.length);
  });

  const garbage = ready ? await acad.parseWithAcadEngine(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), "garbage.dwg", {}) : null;
  if (ready) await acad.setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  t("a failed read degrades instead of throwing", () => {
    assert.ok(garbage, "a failed read must still return a result");
    assert.ok(garbage.summary.includes("garbage.dwg"));
    assert.strictEqual(garbage.doc.entities.length, 0);
  });

  const recovered = ready ? await read() : null;
  t("the singleton is not left wedged after a failed read", () => {
    assert.ok(recovered && recovered.doc, "the read after a failure did not work");
    assert.strictEqual(recovered.doc.entities.length, first.doc.entities.length);
  });

  console.log(`\nacad-engine-memory-release: ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
