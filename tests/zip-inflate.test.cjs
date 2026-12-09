/* ZIP inflate with a byte-counted limit (P0-08).
 *
 * Compiles the real src/modules/ifc-semantics/zip-inflate.ts and exercises
 * it with mock JSZip entries: a streaming entry (internalStream), an
 * async-only entry, and over-limit entries in both modes. An over-limit
 * entry must be rejected mid-inflate with its partial chunks discarded —
 * never materialised.
 *
 * Run: npm run test:zip-inflate
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-zip-inflate-"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction");
execSync(
  `npx tsc src/modules/ifc-semantics/zip-inflate.ts src/core/file-guard.ts --outDir "${out}" --rootDir src --module commonjs --target ES2022 --moduleResolution node --lib ES2022,DOM --skipLibCheck --noCheck`,
  { cwd: root, stdio: "inherit" },
);
const find = (dir, name) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { const r = find(file, name); if (r) return r; }
    else if (entry.name === name) return file;
  }
};
const mod = require(find(out, "zip-inflate.js"));
const { inflateZipEntryWithLimit, inflateZipEntryToBlob, checkInflatedEntrySize, remainingInflateBudget } = mod;

let n = 0;
const t = (label, fn) => { n += 1; fn(); console.log(`  ok ${n} — ${label}`); };
const at = async (label, fn) => { n += 1; await fn(); console.log(`  ok ${n} — ${label}`); };

/** Mock JSZip StreamHelper: resume() emits the chunks, then "end". */
function streamingEntry(chunks, name = "model.ifc") {
  const handlers = {};
  const helper = {
    on: (evt, fn) => { handlers[evt] = fn; return helper; },
    pause: () => { handlers.paused = true; },
    resume: () => {
      for (const c of chunks) {
        if (handlers.paused) break;
        handlers.data?.(c);
      }
      if (!handlers.paused) handlers.end?.();
    },
  };
  return { name, internalStream: () => helper };
}
const bytes = (len, fill = 1) => new Uint8Array(len).fill(fill);

(async () => {
  console.log("zip-inflate: size checks");
  t("checkInflatedEntrySize passes under the limit, rejects over it", () => {
    assert.equal(checkInflatedEntrySize("a.ifc", 100, 1000), null);
    assert.match(checkInflatedEntrySize("a.ifc", 1001, 1000) ?? "", /above the .* inflate limit/);
    assert.match(checkInflatedEntrySize("a.ifc", -1, 1000) ?? "", /invalid inflated size/);
  });
  t("remainingInflateBudget shrinks with what earlier entries already inflated", () => {
    assert.equal(remainingInflateBudget(1000, 0, 1500), 1000);
    assert.equal(remainingInflateBudget(1000, 800, 1500), 700);
    assert.equal(remainingInflateBudget(1000, 2000, 1500), 0);
  });

  console.log("zip-inflate: streaming entries");
  await at("streaming entry under the limit concatenates all chunks", async () => {
    const outBytes = await inflateZipEntryWithLimit(streamingEntry([bytes(3, 1), bytes(2, 2)]), 10, "model.ifc");
    assert.equal(outBytes.byteLength, 5);
    assert.deepEqual([...outBytes], [1, 1, 1, 2, 2]);
  });
  await at("streaming entry over the limit is rejected mid-inflate, not materialised", async () => {
    await assert.rejects(
      () => inflateZipEntryWithLimit(streamingEntry([bytes(6), bytes(6)]), 10, "bomb.ifc"),
      /inflated to .* above the .* inflate limit/,
    );
  });
  await at("streaming entry that errors mid-inflate rejects with that error", async () => {
    const errHelper = {
      on: (evt, fn) => { if (evt === "error") setTimeout(() => fn(new Error("crc mismatch")), 0); return errHelper; },
      pause: () => {},
      resume: () => {},
    };
    const bad = { name: "bad.ifc", internalStream: () => errHelper };
    await assert.rejects(() => inflateZipEntryWithLimit(bad, 1000), /crc mismatch/);
  });

  console.log("zip-inflate: async-only fallback");
  await at("async-only entry under the limit passes", async () => {
    const e = { name: "a.ifc", async: async () => bytes(5) };
    assert.equal((await inflateZipEntryWithLimit(e, 10)).byteLength, 5);
  });
  await at("async-only entry over the limit is rejected after the check (declared sizes are not trusted)", async () => {
    const e = { name: "a.ifc", async: async () => bytes(11) };
    await assert.rejects(() => inflateZipEntryWithLimit(e, 10), /above the .* inflate limit/);
  });
  await at("entry with neither API rejects", async () => {
    await assert.rejects(() => inflateZipEntryWithLimit({ name: "x.ifc" }, 10), /cannot be inflated/);
  });

  console.log("zip-inflate: Blob output (no contiguous buffer)");
  await at("streaming entry becomes a Blob with every byte, across the 64 MiB fold boundary", async () => {
    const chunks = [bytes(40 * 1024 * 1024, 1), bytes(40 * 1024 * 1024, 2), bytes(7, 3)];
    const blob = await inflateZipEntryToBlob(streamingEntry(chunks), 200 * 1024 * 1024);
    assert.equal(blob.size, 80 * 1024 * 1024 + 7);
    const tail = new Uint8Array(await blob.slice(blob.size - 7).arrayBuffer());
    assert.deepEqual([...tail], [3, 3, 3, 3, 3, 3, 3]);
    const mid = new Uint8Array(await blob.slice(40 * 1024 * 1024 - 1, 40 * 1024 * 1024 + 1).arrayBuffer());
    assert.deepEqual([...mid], [1, 2]);
  });
  await at("Blob output still rejects an over-limit entry mid-stream", async () => {
    await assert.rejects(() => inflateZipEntryToBlob(streamingEntry([bytes(6), bytes(6)]), 10), /above the .* inflate limit/);
  });
  await at("async-only entry falls back to a Blob", async () => {
    const blob = await inflateZipEntryToBlob({ name: "a.ifc", async: async () => bytes(5) }, 10);
    assert.equal(blob.size, 5);
  });

  console.log(`zip-inflate: ${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
