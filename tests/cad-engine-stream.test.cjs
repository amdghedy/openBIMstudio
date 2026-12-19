// Guard for the streaming read path in the acadrust bridge.
//
// The viewer used to get a drawing as one JSON string: on a 185k-entity DWG that
// was a 60 MB payload and a 1 GB tab (#868). obim_stream_open answers with the
// document's tables and an entity count, and obim_stream_batch hands the entity
// list over in slices. These assertions hold the two halves to the same answer as
// the single-shot read, byte for byte, so a batch can never quietly drop or
// reorder an entity, and they check the slice really is a slice.
const fs = require("fs"), path = require("path"), assert = require("assert"), crypto = require("crypto");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const wasm = fs.readFileSync(path.join(root, "public", "cad-engine", "obim-cad-engine.wasm"));
const instance = new WebAssembly.Instance(new WebAssembly.Module(wasm), {});
const ex = instance.exports;
const dec = new TextDecoder();

function frameAt(ptr) {
  const dv = new DataView(ex.memory.buffer);
  const len = dv.getUint32(ptr, true);
  const text = dec.decode(new Uint8Array(ex.memory.buffer).slice(ptr + 4, ptr + 4 + len));
  ex.obim_free(ptr, len + 4);
  return { text, len };
}

function loadFixture(name) {
  const bytes = fs.readFileSync(path.join(root, "tests", "fixtures", name));
  const ptr = ex.obim_alloc(bytes.length);
  new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
  return { ptr, len: bytes.length };
}

const sha = (items) => {
  const h = crypto.createHash("sha256");
  for (const e of items) h.update(JSON.stringify(e));
  return h.digest("hex");
};

function readOnce(name) {
  const { ptr, len } = loadFixture(name);
  const doc = JSON.parse(frameAt(ex.obim_read(ptr, len)).text);
  ex.obim_free(ptr, len);
  return doc;
}

function streamAll(name, batchSize) {
  const { ptr, len } = loadFixture(name);
  const meta = JSON.parse(frameAt(ex.obim_stream_open(ptr, len)).text);
  ex.obim_free(ptr, len);
  const entities = [];
  const sizes = [];
  let got = 0;
  while (got < meta.document.entityCount) {
    const batch = frameAt(ex.obim_stream_batch(got, batchSize));
    sizes.push(batch.len);
    const parsed = JSON.parse(batch.text);
    assert.equal(parsed.ok, true, `batch at ${got} failed: ${batch.text.slice(0, 200)}`);
    assert.equal(parsed.start, got, "a batch must say which entity it starts at");
    assert.equal(parsed.count, parsed.entities.length, "count must match the entities sent");
    entities.push(...parsed.entities);
    got += parsed.count;
    assert.ok(parsed.count > 0, "a short batch before the end would loop forever");
  }
  ex.obim_stream_close();
  return { meta, entities, sizes };
}

console.log("== acadrust streaming read ==");

t("bridge: streaming exports exist and the single-shot read is unchanged", () => {
  for (const fn of ["obim_stream_open", "obim_stream_batch", "obim_stream_close", "obim_read"]) {
    assert.equal(typeof ex[fn], "function", `missing export ${fn}`);
  }
});

for (const fixture of ["sample_2018.dwg", "sample_2000.dwg", "render-parity.dwg", "image-reference.dwg", "saved-state.dwg"]) {
  t(`${fixture}: streamed entities are the same entities as the single-shot read`, () => {
    const once = readOnce(fixture);
    const { meta, entities } = streamAll(fixture, 25);
    assert.equal(meta.ok, true);
    assert.equal(meta.format, "dwg");
    assert.equal(meta.document.entityCount, once.document.entities.length, "entity count must match the read");
    assert.equal(entities.length, once.document.entities.length, "streamed entity count must match the read");
    assert.equal(sha(entities), sha(once.document.entities), "streamed entities differ from the read");
    // The tables ride in the first answer, so the viewer can set up layers,
    // blocks and styles before any geometry arrives.
    for (const key of ["layers", "blockRecords", "linetypes", "textStyles", "dimStyles", "header", "views", "ucs"]) {
      assert.deepEqual(meta.document[key], once.document[key], `document.${key} differs from the read`);
    }
    assert.equal(meta.document.entities, undefined, "the first answer must not carry the entity list");
    assert.equal(meta.stats.entities, once.stats.entities, "read stats must match the single-shot read");
  });
}

t("batches slice the list: small slices, every entity once, no repeats", () => {
  const whole = readOnce("render-parity.dwg");
  const { entities, sizes } = streamAll("render-parity.dwg", 5);
  assert.ok(sizes.length > 1, "a 5-entity batch must take more than one call");
  assert.ok(Math.max(...sizes) < JSON.stringify(whole.document.entities).length, "a batch must be smaller than the whole list");
  const handles = entities.map((e) => String(e.handle ?? ""));
  assert.equal(new Set(handles).size, handles.length, "an entity was handed over twice");
  assert.deepEqual(entities.map((e) => e.type), whole.document.entities.map((e) => e.type), "batch order must follow the drawing order");
});

t("a batch past the end is empty, not an error, and closing ends the session", () => {
  const { ptr, len } = loadFixture("r11_entities_2d.dwg");
  const meta = JSON.parse(frameAt(ex.obim_stream_open(ptr, len)).text);
  ex.obim_free(ptr, len);
  const past = JSON.parse(frameAt(ex.obim_stream_batch(meta.document.entityCount + 5, 10)).text);
  assert.equal(past.ok, true);
  assert.equal(past.count, 0);
  ex.obim_stream_close();
  const closed = JSON.parse(frameAt(ex.obim_stream_batch(0, 10)).text);
  assert.equal(closed.ok, false, "a batch with no open session must say so");
  assert.match(closed.error, /no-session/);
});

t("opening a drawing that is not a drawing fails as JSON, not a trap", () => {
  const bytes = Buffer.from("this is not a drawing\n");
  const ptr = ex.obim_alloc(bytes.length);
  new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
  const out = JSON.parse(frameAt(ex.obim_stream_open(ptr, bytes.length)).text);
  ex.obim_free(ptr, bytes.length);
  assert.equal(out.ok, false);
  assert.ok(out.error, "a failed open must carry a reason");
});

console.log(`\ncad-engine-stream: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
